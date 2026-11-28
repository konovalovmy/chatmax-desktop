const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    // Папка данных (чаты)
    selectDataFolder: () => ipcRenderer.invoke('select-data-folder'),
    getDataFolder: () => ipcRenderer.invoke('get-data-folder'),
    
    // Папка моделей
    selectModelsFolder: () => ipcRenderer.invoke('select-models-folder'),
    getModelsFolder: () => ipcRenderer.invoke('get-models-folder'),
    scanLocalModels: () => ipcRenderer.invoke('scan-local-models'),
    
    // Управление llama-server
    startLlamaServer: (modelPath, options) => ipcRenderer.invoke('start-llama-server', modelPath, options),
    stopLlamaServer: () => ipcRenderer.invoke('stop-llama-server'),
    isLlamaServerRunning: () => ipcRenderer.invoke('is-llama-server-running'),
    
    // Слушатель статуса сервера
    onServerStatusChanged: (callback) => {
        const listener = (event, data) => callback(data);
        ipcRenderer.on('server-status-changed', listener);
        return () => ipcRenderer.removeListener('server-status-changed', listener);
    },
    
    // Файловые операции
    saveFile: (relativePath, content) => ipcRenderer.invoke('save-file', relativePath, content),
    readFile: (relativePath) => ipcRenderer.invoke('read-file', relativePath),
    deleteFile: (relativePath) => ipcRenderer.invoke('delete-file', relativePath),
    listChats: () => ipcRenderer.invoke('list-chats'),
    
    // Экспорт
    exportChatMarkdown: (chat) => ipcRenderer.invoke('export-chat-markdown', chat),
    
    // API запросы (ОБЫЧНЫЙ — для генерации названия и vision)
    sendLLMRequest: (url, options) => ipcRenderer.invoke('send-llm-request', url, options),
    
    // API запросы (СТРИМ — для обычных чатов)
    sendLLMStreamRequest: (url, options) => ipcRenderer.invoke('send-llm-stream-request', url, options),
    onLLMStreamToken: (callback) => {
        const listener = (event, data) => callback(data);
        ipcRenderer.on('llm-stream-token', listener);
        return () => ipcRenderer.removeListener('llm-stream-token', listener);
    },
    onLLMStreamEnd: (callback) => {
        const listener = (event, data) => callback(data);
        ipcRenderer.on('llm-stream-end', listener);
        return () => ipcRenderer.removeListener('llm-stream-end', listener);
    },
    
    // Тест подключения
    testModelConnection: (url, apiKey) => ipcRenderer.invoke('test-model-connection', url, apiKey)
	
	    // Проверка обновлений
    checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
    downloadAndInstallUpdate: (url, fileName) => ipcRenderer.invoke('download-and-install-update', url, fileName)
	
	// Автообновление
	checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
	downloadUpdate: (url) => ipcRenderer.invoke('download-update', url),
	onUpdateAvailable: (callback) => {
		const listener = (event, data) => callback(data);
		ipcRenderer.on('update-available', listener);
		return () => ipcRenderer.removeListener('update-available', listener);
	},
	onUpdateNotAvailable: (callback) => {
		const listener = (event, data) => callback(data);
		ipcRenderer.on('update-not-available', listener);
		return () => ipcRenderer.removeListener('update-not-available', listener);
	},
	onUpdateError: (callback) => {
		const listener = (event, data) => callback(data);
		ipcRenderer.on('update-error', listener);
		return () => ipcRenderer.removeListener('update-error', listener);
	},
});