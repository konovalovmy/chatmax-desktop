const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

let mainWindow;
let dataFolderPath = '';
let modelsFolderPath = '';
let llamaServerProcess = null;
let llamaServerPort = 8080;
let serverAlive = false;

function loadSettings() {
    const settingsPath = path.join(app.getPath('userData'), 'app-settings.json');
    if (fs.existsSync(settingsPath)) {
        const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
        dataFolderPath = settings.dataFolderPath || '';
        modelsFolderPath = settings.modelsFolderPath || '';
    }
}

function saveSettings() {
    const settingsPath = path.join(app.getPath('userData'), 'app-settings.json');
    fs.writeFileSync(settingsPath, JSON.stringify({ dataFolderPath, modelsFolderPath }, null, 2));
}

function createWindow() {
    const iconPath = app.isPackaged 
        ? path.join(process.resourcesPath, 'app.asar.unpacked', 'build', 'icon.ico')
        : path.join(__dirname, 'build', 'icon.ico');

    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        backgroundColor: '#111827',
        icon: fs.existsSync(iconPath) ? iconPath : undefined,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false
        }
    });
    mainWindow.setTitle('ChatMax');

    if (process.env.NODE_ENV === 'development') {
        mainWindow.loadURL('http://localhost:5173');
        mainWindow.webContents.openDevTools();
    } else {
        mainWindow.loadFile(path.join(__dirname, 'dist/index.html'));
    }
}

app.whenReady().then(() => {
    loadSettings();
    createWindow();
});

app.on('window-all-closed', () => {
    stopLlamaServer();
    if (process.platform !== 'darwin') app.quit();
});

function stopLlamaServer() {
    if (llamaServerProcess) {
        console.log('Останавливаем llama-server...');
        try {
            llamaServerProcess.kill();
        } catch (e) {}
        llamaServerProcess = null;
        serverAlive = false;
    }
}

// === ВЫБОР ПАПКИ МОДЕЛЕЙ ===
ipcMain.handle('select-models-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory', 'createDirectory']
    });
    if (!result.canceled && result.filePaths.length > 0) {
        modelsFolderPath = result.filePaths[0];
        saveSettings();
        return modelsFolderPath;
    }
    return null;
});

ipcMain.handle('get-models-folder', () => modelsFolderPath);

ipcMain.handle('scan-local-models', async () => {
    if (!modelsFolderPath) return [];
    if (!fs.existsSync(modelsFolderPath)) return [];
    
    const files = fs.readdirSync(modelsFolderPath)
        .filter(f => f.endsWith('.gguf'))
        .map(filename => {
            const fullPath = path.join(modelsFolderPath, filename);
            const stats = fs.statSync(fullPath);
            return {
                name: filename,
                path: fullPath,
                size: stats.size
            };
        });
    
    return files;
});

// === ЗАПУСК LLAMA-SERVER С АВТОПОДБОРОМ ===
ipcMain.handle('start-llama-server', async (event, modelPath, options = {}) => {
    stopLlamaServer();
    
    const isPackaged = app.isPackaged;
    const serverPath = isPackaged 
        ? path.join(process.resourcesPath, 'app.asar.unpacked', 'bin', 'llama-server.exe')
        : path.join(__dirname, 'bin', 'llama-server.exe');

    console.log('=== ОТЛАДКА ПУТИ ===');
    console.log('Режим сборки:', isPackaged ? 'PROD' : 'DEV');
    console.log('Путь к серверу:', serverPath);
    console.log('Файл существует:', fs.existsSync(serverPath));
    
    if (!fs.existsSync(serverPath)) {
        return { success: false, error: `Файл не найден: ${serverPath}. Убедитесь, что папка bin распакована.` };
    }
    
    if (!fs.existsSync(modelPath)) {
        return { success: false, error: 'Файл модели не найден' };
    }
    
    async function tryStartWithLayers(ngl) {
        return new Promise((resolve) => {
            serverAlive = false;
            
            const args = [
                '-m', modelPath,
                '--host', '127.0.0.1',
                '--port', llamaServerPort.toString(),
                '--n-gpu-layers', ngl.toString(),
                '--threads', (options.cpuThreads || 4).toString(),
                '--ctx-size', (options.contextSize || 4096).toString(),
                '--flash-attn', 'on',
                '--cache-type-k', 'q8_0',
                '--cache-type-v', 'q8_0',
                '--batch-size', '512',
                '--ubatch-size', '512'
            ];

            // === АВТО-ПОИСК ФАЙЛА ПРОЕКТОРА (mmproj) ===
            const modelDir = path.dirname(modelPath);
            const filesInDir = fs.readdirSync(modelDir);
            const mmprojFile = filesInDir.find(f => f.toLowerCase().startsWith('mmproj') && f.endsWith('.gguf'));
            
            if (mmprojFile) {
                const mmprojPath = path.join(modelDir, mmprojFile);
                args.push('--mmproj', mmprojPath);
                console.log(`✅ [Авто-детект] Найден и подключен проектор: ${mmprojFile}`);
            } else {
                console.log('⚠️ [Авто-детект] Файл проектора (mmproj) не найден в папке модели.');
            }
            
            console.log(`[Попытка ngl=${ngl}] Запуск:`, args.join(' '));
            
            const proc = spawn(serverPath, args, {
                detached: false,
                stdio: ['ignore', 'pipe', 'pipe']
            });
            
            let stderrLog = '';
            
            proc.stderr.on('data', (data) => {
                const line = data.toString();
                stderrLog += line;
                console.error('[llama-server]', line);
                if (line.includes('listening on') || line.includes('HTTP server listening')) {
                    serverAlive = true;
                }
            });
            
            proc.stdout.on('data', (data) => {
                const line = data.toString();
                console.log('[llama-server]', line);
                if (line.includes('listening on')) {
                    serverAlive = true;
                }
            });
            
            proc.on('exit', (code, signal) => {
                console.log(`[Попытка ngl=${ngl}] Завершился: код=${code}`);
                serverAlive = false;
                
                const isOom = stderrLog.includes('ErrorOutOfDeviceMemory') || 
                              stderrLog.includes('failed to allocate') ||
                              stderrLog.includes('failed to fit params');
                
                resolve({ success: serverAlive, oom: isOom, ngl });
            });
            
            proc.on('error', (err) => {
                console.error(`[Попытка ngl=${ngl}] Ошибка запуска:`, err.message, err.code);
                const isFileNotFound = err.code === 'ENOENT';
                resolve({ success: false, oom: !isFileNotFound, ngl, isFileNotFound });
            });
            
            const maxWait = 90000;
            const startTime = Date.now();
            
            const checkInterval = setInterval(() => {
                if (serverAlive) {
                    clearInterval(checkInterval);
                    fetch(`http://127.0.0.1:${llamaServerPort}/v1/models`)
                        .then(r => {
                            if (r.ok) {
                                llamaServerProcess = proc;
                                resolve({ success: true, oom: false, ngl });
                            } else {
                                proc.kill();
                                resolve({ success: false, oom: false, ngl });
                            }
                        })
                        .catch(() => {
                            proc.kill();
                            resolve({ success: false, oom: false, ngl });
                        });
                } else if (Date.now() - startTime > maxWait) {
                    clearInterval(checkInterval);
                    proc.kill();
                    resolve({ success: false, oom: false, ngl, timeout: true });
                }
            }, 500);
        });
    }
    
    const autoMode = options.gpuLayers === -1 || options.gpuLayers === 'auto';
    let fileNotFound = false;
    let lastOom = false;
    
    if (autoMode) {
        console.log('=== АВТОПОДБОР GPU-СЛОЁВ ===');
        const attempts = [99, 80, 60, 45, 30, 20, 10, 0];
        
        for (const ngl of attempts) {
            const result = await tryStartWithLayers(ngl);
            
            if (result.success) {
                console.log(`✅ АВТОПОДБОР: успешно с ngl=${ngl}`);
                return { success: true, url: `http://127.0.0.1:${llamaServerPort}/v1`, modelName: path.basename(modelPath), autoNgl: ngl };
            }
            
            lastOom = result.oom;
            if (result.isFileNotFound) fileNotFound = true;
            
            console.log(`❌ ngl=${ngl} не сработал (oom=${result.oom}, fileNotFound=${result.isFileNotFound})`);
            
            if (!result.oom && !result.timeout && !result.isFileNotFound) {
                break;
            }
        }
        
        return { 
            success: false, 
            error: fileNotFound 
                ? 'Не найден файл llama-server.exe. Проверьте установку.' 
                : (lastOom ? 'Не удалось запустить даже на CPU. Не хватает оперативной памяти.' : 'Неизвестная ошибка при запуске сервера')
        };
    } else {
        const result = await tryStartWithLayers(options.gpuLayers || 45);
        
        if (result.success) {
            return { success: true, url: `http://127.0.0.1:${llamaServerPort}/v1`, modelName: path.basename(modelPath) };
        }
        
        return { 
            success: false, 
            error: result.isFileNotFound 
                ? 'Не найден файл llama-server.exe.' 
                : (result.oom ? `Не хватает памяти для ${options.gpuLayers} слоёв.` : 'Сервер не запустился')
        };
    }
});

ipcMain.handle('stop-llama-server', async () => {
    stopLlamaServer();
    return { success: true };
});

ipcMain.handle('is-llama-server-running', () => {
    return serverAlive;
});

// === ЭКСПОРТ ЧАТА В MARKDOWN ===
ipcMain.handle('export-chat-markdown', async (event, chat) => {
    const result = await dialog.showSaveDialog(mainWindow, {
        defaultPath: `${chat.title || 'chat'}.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }]
    });
    
    if (result.canceled) return { success: false };
    
    let md = `# ${chat.title || 'Чат'}\n\n`;
    md += `Дата: ${new Date(chat.updatedAt || chat.createdAt).toLocaleString('ru-RU')}\n\n`;
    md += `---\n\n`;
    
    for (const msg of (chat.messages || [])) {
        const role = msg.role === 'user' ? '👤 Вы' : '🤖 Ассистент';
        md += `### ${role}\n\n`;
        md += `${msg.content}\n\n`;
        md += `---\n\n`;
    }
    
    fs.writeFileSync(result.filePath, md, 'utf-8');
    return { success: true, path: result.filePath };
});

// === ОБЫЧНЫЙ ЗАПРОС К LLM (для vision и генерации названия) ===
// С ТАЙМАУТОМ 180с через AbortController
ipcMain.handle('send-llm-request', async (event, url, options) => {
    const controller = new AbortController();
    const TIMEOUT_MS = 180000;
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
        const response = await fetch(url, {
            method: options.method || 'POST',
            headers: options.headers,
            body: options.body,
            signal: controller.signal
        });

        if (!response.ok) {
            return {
                success: false,
                error: `HTTP ${response.status}: ${response.statusText}`,
                status: response.status
            };
        }

        const data = await response.json();
        return { success: true, data };
    } catch (error) {
        if (error.name === 'AbortError') {
            return { success: false, error: `Таймаут ${TIMEOUT_MS / 1000}с` };
        }
        return { success: false, error: error.message || String(error) };
    } finally {
        clearTimeout(timer);
    }
});

// === СТРИМИНГ ЗАПРОСА К LLM ===
// С AbortController + hard timeout 180с + idle timeout 60с
ipcMain.handle('send-llm-stream-request', async (event, url, options) => {
    const controller = new AbortController();
    const HARD_TIMEOUT_MS = 180000;  // 3 мин на весь стрим
    const IDLE_TIMEOUT_MS = 60000;   // 60с без токенов → считаем зависшим
    let idleTimer = null;
    let hardTimer = null;

    const cleanup = () => {
        if (idleTimer) clearTimeout(idleTimer);
        if (hardTimer) clearTimeout(hardTimer);
    };

    try {
        hardTimer = setTimeout(() => {
            console.warn('[llm-stream] HARD TIMEOUT, abort');
            controller.abort();
        }, HARD_TIMEOUT_MS);

        const response = await fetch(url, {
            method: 'POST',
            headers: options.headers,
            body: options.body,
            signal: controller.signal
        });

        if (!response.ok) {
            cleanup();
            return {
                success: false,
                error: `HTTP ${response.status}: ${response.statusText}`
            };
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullContent = '';
		let fullReasoning = '';

        const resetIdle = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
                console.warn('[llm-stream] IDLE TIMEOUT, abort');
                controller.abort();
            }, IDLE_TIMEOUT_MS);
        };
        resetIdle();

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                resetIdle();

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';

                for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed.startsWith('data:')) continue;

                    const data = trimmed.slice(5).trim();
                    if (data === '[DONE]') {
						cleanup();
						return { success: true, content: fullContent, reasoning: fullReasoning };
					}

                    try {
						const parsed = JSON.parse(data);
						const delta = parsed.choices?.[0]?.delta || {};

						// reasoning_content — только для отладки, не показываем пользователю
						if (delta.reasoning_content) {
							fullReasoning += delta.reasoning_content;
						}

						// content — это финальный ответ, его и показываем
						if (delta.content) {
							fullContent += delta.content;
							event.sender.send('llm-stream-token', { token: delta.content, content: fullContent });
						}
					} catch (e) {
						// Игнорируем ошибки парсинга отдельных строк
					}
                }
            }
        } catch (streamError) {
            cleanup();
            if (fullContent) {
                console.warn('[llm-stream] Stream aborted, returning partial:', streamError.message);
                return { success: true, content: fullContent, partial: true };
            }
            return { success: false, error: streamError.message || 'Stream aborted' };
        }

        cleanup();
		return { success: true, content: fullContent, reasoning: fullReasoning };
    } catch (error) {
        cleanup();
        if (error.name === 'AbortError') {
            return {
                success: false,
                error: 'Таймаут: сервер не завершил поток. Попробуйте ещё раз.'
            };
        }
        return { success: false, error: error.message || String(error) };
    }
});

// === ТЕСТ ПОДКЛЮЧЕНИЯ ===
ipcMain.handle('test-model-connection', async (event, url, apiKey) => {
    try {
        const headers = { 'Content-Type': 'application/json' };
        if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

        const response = await fetch(`${url}/models`, {
            method: 'GET',
            headers
        });

        if (response.ok) {
            const data = await response.json();
            return { success: true, models: data.data || [] };
        } else {
            return { success: false, error: `HTTP ${response.status}` };
        }
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// === ФАЙЛОВЫЕ ОПЕРАЦИИ ===
ipcMain.handle('select-data-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory', 'createDirectory']
    });
    if (!result.canceled && result.filePaths.length > 0) {
        dataFolderPath = result.filePaths[0];
        saveSettings();
        fs.mkdirSync(path.join(dataFolderPath, 'chats'), { recursive: true });
        return dataFolderPath;
    }
    return null;
});

ipcMain.handle('get-data-folder', () => dataFolderPath);

ipcMain.handle('save-file', async (event, relativePath, content) => {
    if (!dataFolderPath) throw new Error('Папка данных не выбрана');
    const fullPath = path.join(dataFolderPath, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, JSON.stringify(content, null, 2), 'utf-8');
    return true;
});

ipcMain.handle('read-file', async (event, relativePath) => {
    if (!dataFolderPath) throw new Error('Папка данных не выбрана');
    const fullPath = path.join(dataFolderPath, relativePath);
    if (!fs.existsSync(fullPath)) return null;
    return JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
});

ipcMain.handle('delete-file', async (event, relativePath) => {
    if (!dataFolderPath) throw new Error('Папка данных не выбрана');
    const fullPath = path.join(dataFolderPath, relativePath);
    if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
        return true;
    }
    return false;
});

ipcMain.handle('list-chats', async () => {
    if (!dataFolderPath) return [];
    const chatsDir = path.join(dataFolderPath, 'chats');
    if (!fs.existsSync(chatsDir)) return [];
    
    const results = [];
    const files = fs.readdirSync(chatsDir).filter(f => f.endsWith('.json'));
    
    for (const filename of files) {
        try {
            const fullPath = path.join(chatsDir, filename);
            const raw = fs.readFileSync(fullPath, 'utf-8');
            const content = JSON.parse(raw);
            
            if (content && content.id && content.title) {
                results.push({
                    filename,
                    id: content.id,
                    title: content.title,
                    updatedAt: content.updatedAt || content.createdAt || ''
                });
            }
        } catch (err) {
            console.error(`Ошибка чтения файла ${filename}:`, err.message);
        }
    }
    
    return results.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
// === ПРОВЕРКА ОБНОВЛЕНИЙ ЧЕРЕЗ GITHUB RELEASES ===
ipcMain.handle('check-for-updates', async () => {
    // ЗАМЕНИТЕ на ваш реальный репозиторий!
    const REPO_OWNER = 'ваш-логин';  // Например: 'john-doe'
    const REPO_NAME = 'chatmax';     // Например: 'chatmax'
    
    const currentVersion = app.getVersion(); // Берёт из package.json
    const apiUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;
    
    try {
        const response = await fetch(apiUrl, {
            headers: { 'User-Agent': 'ChatMax' }
        });
        
        if (!response.ok) {
            return { success: false, error: `GitHub API вернул ${response.status}` };
        }
        
        const release = await response.json();
        const latestVersion = release.tag_name.replace(/^v/, ''); // Убираем "v" если есть
        
        console.log(`[Обновления] Текущая: ${currentVersion}, Последняя: ${latestVersion}`);
        
        if (latestVersion === currentVersion) {
            return { 
                success: true, 
                hasUpdate: false, 
                currentVersion, 
                latestVersion 
            };
        }
        
        // Находим .exe файл в ассетах
        const exeAsset = release.assets.find(a => a.name.endsWith('.exe'));
        if (!exeAsset) {
            return { 
                success: false, 
                error: 'Не найден .exe файл в релизе',
                hasUpdate: true,
                currentVersion,
                latestVersion,
                releaseNotes: release.body
            };
        }
        
        return {
            success: true,
            hasUpdate: true,
            currentVersion,
            latestVersion,
            downloadUrl: exeAsset.browser_download_url,
            releaseNotes: release.body,
            fileName: exeAsset.name
        };
    } catch (error) {
        return { success: false, error: error.message };
    }
});

// === СКАЧИВАНИЕ И УСТАНОВКА ОБНОВЛЕНИЯ ===
ipcMain.handle('download-and-install-update', async (event, downloadUrl, fileName) => {
    try {
        const response = await fetch(downloadUrl);
        if (!response.ok) {
            return { success: false, error: `HTTP ${response.status}` };
        }
        
        // Скачиваем в папку загрузок пользователя
        const downloadsPath = app.getPath('downloads');
        const filePath = path.join(downloadsPath, fileName || 'ChatMax-Update.exe');
        
        const buffer = await response.arrayBuffer();
        fs.writeFileSync(filePath, Buffer.from(buffer));
        
        console.log(`[Обновления] Скачано: ${filePath}`);
        
        // Запускаем установщик
        const { spawn } = require('child_process');
        spawn(filePath, [], { detached: true, stdio: 'ignore' });
        
        // Закрываем текущее приложение
        app.quit();
        
        return { success: true, path: filePath };
    } catch (error) {
        return { success: false, error: error.message };
    }
});
// === АВТООБНОВЛЕНИЕ ЧЕРЕЗ GITHUB RELEASES ===
const { net, shell } = require('electron');

// Синхронная проверка обновлений (возвращает объект с информацией)
ipcMain.handle('check-for-updates', async () => {
    const currentVersion = app.getVersion();
    const repoOwner = 'konovalovmy';
    const repoName = 'chatmax-desktop';
    
    console.log(`[Обновление] Текущая версия: ${currentVersion}`);
    
    return new Promise((resolve) => {
        const request = net.request({
            method: 'GET',
            url: `https://api.github.com/repos/${repoOwner}/${repoName}/releases/latest`,
            headers: {
                'User-Agent': 'ChatMax'
            }
        });
        
        let data = '';
        
        request.on('response', (response) => {
            response.on('data', (chunk) => {
                data += chunk;
            });
            
            response.on('end', () => {
                try {
                    const release = JSON.parse(data);
                    const latestVersion = release.tag_name.replace('v', '');
                    
                    console.log(`[Обновление] Последняя версия: ${latestVersion}`);
                    
                    if (compareVersions(latestVersion, currentVersion) > 0) {
                        // Находим .exe файл
                        const exeAsset = release.assets.find(a => 
                            a.name.endsWith('.exe') && !a.name.includes('blockmap')
                        );
                        
                        if (exeAsset) {
                            resolve({
                                success: true,
                                hasUpdate: true,
                                currentVersion,
                                latestVersion,
                                releaseNotes: release.body || 'Нет описания изменений',
                                downloadUrl: exeAsset.browser_download_url,
                                fileName: exeAsset.name
                            });
                        } else {
                            resolve({
                                success: true,
                                hasUpdate: false,
                                currentVersion,
                                error: 'Файл обновления не найден'
                            });
                        }
                    } else {
                        resolve({
                            success: true,
                            hasUpdate: false,
                            currentVersion
                        });
                    }
                } catch (error) {
                    console.error('[Обновление] Ошибка парсинга:', error);
                    resolve({
                        success: false,
                        hasUpdate: false,
                        currentVersion,
                        error: error.message
                    });
                }
            });
        });
        
        request.on('error', (error) => {
            console.error('[Обновление] Ошибка запроса:', error);
            resolve({
                success: false,
                hasUpdate: false,
                currentVersion,
                error: error.message
            });
        });
        
        request.end();
    });
});

// Скачивание и запуск установщика
ipcMain.handle('download-and-install-update', async (event, downloadUrl, fileName) => {
    try {
        console.log(`[Обновление] Скачиваем: ${downloadUrl}`);
        
        // Открываем ссылку в браузере для скачивания
        shell.openExternal(downloadUrl);
        
        return {
            success: true,
            message: 'Загрузка началась в браузере'
        };
    } catch (error) {
        console.error('[Обновление] Ошибка скачивания:', error);
        return {
            success: false,
            error: error.message
        };
    }
});

// Сравнение версий
function compareVersions(v1, v2) {
    const parts1 = v1.split('.').map(Number);
    const parts2 = v2.split('.').map(Number);
    
    for (let i = 0; i < 3; i++) {
        const a = parts1[i] || 0;
        const b = parts2[i] || 0;
        if (a > b) return 1;
        if (a < b) return -1;
    }
    return 0;
}


});