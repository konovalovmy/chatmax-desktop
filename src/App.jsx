import React, { useState, useEffect } from 'react';

// CSS-анимации
if (typeof document !== 'undefined') {
  const styleId = 'chatmax-styles';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      @keyframes blink {
        0%, 50% { opacity: 1; }
        51%, 100% { opacity: 0; }
      }
      @keyframes slideIn {
        from { transform: translateX(100%); opacity: 0; }
        to { transform: translateX(0); opacity: 1; }
      }
      @keyframes fadeOut {
        from { opacity: 1; }
        to { opacity: 0; }
      }
      .toast-enter { animation: slideIn 0.3s ease-out; }
      .toast-exit { animation: fadeOut 0.3s ease-out forwards; }
    `;
    document.head.appendChild(style);
  }
}

export default function App() {
  // === СОСТОЯНИЕ ===
  const [dataFolder, setDataFolder] = useState('');
  const [chats, setChats] = useState([]);
  const [currentChat, setCurrentChat] = useState(null);
  const [message, setMessage] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [models, setModels] = useState([]);
  const [experts, setExperts] = useState([]);
  const [selectedModelId, setSelectedModelId] = useState('');
  const [selectedExpertId, setSelectedExpertId] = useState('');

  const [activeModal, setActiveModal] = useState(null);
  const [sidebarWidth, setSidebarWidth] = useState(288);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [editingChatId, setEditingChatId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');

  const [selectMode, setSelectMode] = useState(false);
  const [selectedChats, setSelectedChats] = useState([]);

  const [localModels, setLocalModels] = useState([]);
  const [selectedLocalModel, setSelectedLocalModel] = useState(null);
  const [serverRunning, setServerRunning] = useState(false);
  const [serverLoading, setServerLoading] = useState(false);
  const [localModelUrl, setLocalModelUrl] = useState('http://127.0.0.1:8080/v1');

  const [newModel, setNewModel] = useState({ name: '', modelName: '', provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '' });
  const [newExpert, setNewExpert] = useState({ name: '', systemPrompt: '' });
  
  const [updateInfo, setUpdateInfo] = useState(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const [settings, setSettings] = useState({
    temperature: 0.7,
    maxTokens: 1500,
    contextSize: 4096,
    autoGenerateTitle: true,
    fontSize: 'medium',
    gpuLayers: 45,
    cpuThreads: 4,
    chatMode: 'normal'
  });

  const [appVersion] = useState('1.0.0');

  const [isStreaming, setIsStreaming] = useState(false);
  const [streamContent, setStreamContent] = useState('');
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false);
  const chatEndRef = React.useRef(null);

  const [attachedImage, setAttachedImage] = useState(null);
  const fileInputRef = React.useRef(null);

  // === СИНХРОННЫЙ ЗАМОК ОТПРАВКИ ===
  const sendingRef = React.useRef(false);

  // === ВСЕГДА АКТУАЛЬНЫЙ СНИМОК currentChat ===
  const currentChatRef = React.useRef(null);
  useEffect(() => {
    currentChatRef.current = currentChat;
  }, [currentChat]);

  // Toast-уведомления
  const [toasts, setToasts] = useState([]);

  function showToast(message, type = 'info', duration = 4000) {
    const id = Date.now().toString();
    setToasts(prev => [...prev, { id, message, type, exiting: false }]);
    setTimeout(() => {
      setToasts(prev => prev.map(t => t.id === id ? { ...t, exiting: true } : t));
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== id));
      }, 300);
    }, duration);
  }

  // === ПОДПИСКИ НА IPC ===
  useEffect(() => {
    loadInitialData();

    const unsubscribeUpdateAvailable = window.electronAPI.onUpdateAvailable((data) => {
        setUpdateInfo(data);
    });

    const unsubscribeUpdateNotAvailable = window.electronAPI.onUpdateNotAvailable((data) => {
        showToast(`✅ У вас последняя версия (${data.currentVersion})`, 'success');
    });

    const unsubscribeUpdateError = window.electronAPI.onUpdateError((data) => {
        showToast(`❌ Ошибка проверки обновлений: ${data.error}`, 'error');
    });

    const unsubscribeToken = window.electronAPI.onLLMStreamToken((data) => {
      if (window.__activeRequestId) {
        setStreamContent(data.content);
      }
    });

    const unsubscribeEnd = window.electronAPI.onLLMStreamEnd(() => {
      // no-op: isStreaming сбрасывается в sendRequestToModel
    });

    return () => {
        if (unsubscribeStatus) unsubscribeStatus();
        if (unsubscribeToken) unsubscribeToken();
        if (unsubscribeEnd) unsubscribeEnd();
        if (unsubscribeUpdateAvailable) unsubscribeUpdateAvailable();
        if (unsubscribeUpdateNotAvailable) unsubscribeUpdateNotAvailable();
        if (unsubscribeUpdateError) unsubscribeUpdateError();
    };
  }, []);

  // Горячие клавиши
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.ctrlKey && e.key === 'n') {
        e.preventDefault();
        handleNewChat();
      }
      if (e.ctrlKey && e.key === 'f') {
        e.preventDefault();
        const searchInput = document.querySelector('input[placeholder="Поиск по чатам... (Ctrl+F)"]');
        if (searchInput) searchInput.focus();
      }
      if (e.key === 'Escape' && activeModal) {
        setActiveModal(null);
      }
      if (e.ctrlKey && e.key === 'Enter' && message.trim() && !isStreaming) {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== 'TEXTAREA' && activeTag !== 'INPUT') {
          e.preventDefault();
          handleSendMessage();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeModal, message, isStreaming]);

  // Автоскролл
  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [streamContent, currentChat]);

  // Вставка изображений из буфера
  useEffect(() => {
    function handlePaste(e) {
      const items = e.clipboardData.items;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          const blob = items[i].getAsFile();
          const reader = new FileReader();
          reader.onloadend = () => setAttachedImage(reader.result);
          reader.readAsDataURL(blob);
          break;
        }
      }
    }
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  async function loadInitialData() {
    const folder = await window.electronAPI.getDataFolder();
    if (folder) {
      setDataFolder(folder);
      await Promise.all([loadChats(), loadModels(), loadExperts(), loadLocalModels(), loadSettings()]);
    }
  }

  async function loadSettings() {
    const data = await window.electronAPI.readFile('settings.json');
    if (data) {
      setSettings(prev => ({ ...prev, ...data }));
    }
  }

  async function saveSettings(newSettings) {
    const updated = { ...settings, ...newSettings };
    setSettings(updated);
    await window.electronAPI.saveFile('settings.json', updated);
  }

  async function loadChats() {
    try {
      const chatList = await window.electronAPI.listChats();
      setChats(chatList || []);
    } catch (e) {
      console.error('Ошибка загрузки чатов:', e);
      setChats([]);
    }
  }

  async function loadModels() {
    const data = await window.electronAPI.readFile('models.json');
    if (data) {
      setModels(data);
      if (data.length > 0 && !selectedModelId) setSelectedModelId(data[0].id);
    }
  }

  async function loadExperts() {
    const data = await window.electronAPI.readFile('experts.json');
    if (data) setExperts(data);
  }

  async function loadLocalModels() {
    const modelsFolder = await window.electronAPI.getModelsFolder();
    if (modelsFolder) {
      const scanned = await window.electronAPI.scanLocalModels();
      setLocalModels(scanned);
      const running = await window.electronAPI.isLlamaServerRunning();
      setServerRunning(running);
    }
  }

  async function handleSelectFolder() {
    const folder = await window.electronAPI.selectDataFolder();
    if (folder) {
      setDataFolder(folder);
      showToast('✅ Папка чатов изменена', 'success');
      await Promise.all([loadChats(), loadModels(), loadExperts(), loadLocalModels()]);
    }
  }

  async function handleSelectModelsFolder() {
    const folder = await window.electronAPI.selectModelsFolder();
    if (folder) {
      const scanned = await window.electronAPI.scanLocalModels();
      setLocalModels(scanned);
      showToast(`📁 Найдено моделей: ${scanned.length}`, 'success');
    }
  }

  function handleNewChat() {
    const newChat = {
      id: Date.now().toString(),
      title: 'Новый чат',
      modelId: selectedModelId,
      expertId: selectedExpertId,
      messages: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    setCurrentChat(newChat);
    setMessage('');
    showToast('✨ Новый чат создан', 'info', 2000);
  }

  async function handleLoadChat(chatInfo) {
    try {
      if (!chatInfo || !chatInfo.filename) {
        showToast('❌ Файл чата не найден', 'error');
        return;
      }
      const chat = await window.electronAPI.readFile(`chats/${chatInfo.filename}`);
      if (!chat) {
        showToast('❌ Не удалось загрузить чат', 'error');
        return;
      }
      if (!chat.messages || !Array.isArray(chat.messages)) {
        chat.messages = [];
      }
      setCurrentChat(chat);
      if (chat.modelId) setSelectedModelId(chat.modelId);
      if (chat.expertId) setSelectedExpertId(chat.expertId);
    } catch (e) {
      console.error('Ошибка загрузки чата:', e);
      showToast('❌ Ошибка при загрузке чата', 'error');
    }
  }

  async function handleDeleteChat(chatId) {
    const chatToDelete = chats.find(c => c.id === chatId);
    if (!chatToDelete) return;
    if (!confirm(`Удалить чат "${chatToDelete.title}"?`)) return;

    try {
      await window.electronAPI.deleteFile(`chats/${chatToDelete.filename}`);
      showToast('🗑 Чат удалён', 'info', 2000);
    } catch (e) {
      console.error('Ошибка удаления:', e);
      showToast('❌ Ошибка удаления', 'error');
    }

    if (currentChat?.id === chatId) setCurrentChat(null);
    await loadChats();
  }

  function buildApiUrl(baseUrl, endpoint) {
    let url = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
    if (url.endsWith('/v1')) {
      url = url.slice(0, -3);
    }
    return `${url}${endpoint}`;
  }

  // === ОТПРАВКА СООБЩЕНИЯ (с currentChatRef) ===
  async function handleSendMessage() {
    const chat = currentChatRef.current;
    if (!message.trim() || !chat) return;
    if (isStreaming || sendingRef.current) return;

    sendingRef.current = true;
    try {
      const userMessage = {
        role: 'user',
        content: message,
        image: attachedImage,
        timestamp: new Date().toISOString()
      };

      const updatedChat = {
        ...chat,
        messages: [...(chat.messages || []), userMessage],
        modelId: selectedModelId,
        expertId: selectedExpertId,
        updatedAt: new Date().toISOString()
      };

      const filename = `chats/${updatedChat.id}.json`;
      await window.electronAPI.saveFile(filename, updatedChat);
      await loadChats();
      setCurrentChat(updatedChat);
      setMessage('');
      setAttachedImage(null);

      if ((updatedChat.messages?.length || 0) === 1 && settings.autoGenerateTitle) {
        setIsGeneratingTitle(true);
        generateChatTitle(updatedChat.messages)
          .then(async (newTitle) => {
            setIsGeneratingTitle(false);
            const fullChat = await window.electronAPI.readFile(filename);
            if (fullChat) {
              fullChat.title = newTitle;
              fullChat.updatedAt = new Date().toISOString();
              await window.electronAPI.saveFile(filename, fullChat);
              await loadChats();
              // Обновляем ТОЛЬКО title, не трогая messages
              setCurrentChat(prev => (prev?.id === fullChat.id ? { ...prev, title: newTitle } : prev));
            }
          })
          .catch(() => setIsGeneratingTitle(false));
      }

      await sendRequestToModel(updatedChat);
    } finally {
      sendingRef.current = false;
    }
  }

  // === ОТПРАВКА ЗАПРОСА К МОДЕЛИ ===
  async function sendRequestToModel(chatSnapshot) {
    console.log('=== sendRequestToModel вызвана ===', chatSnapshot.id);

    // Перечитываем актуальное состояние с диска
    let chat = chatSnapshot;
    try {
      const fromDisk = await window.electronAPI.readFile(`chats/${chatSnapshot.id}.json`);
      if (fromDisk && Array.isArray(fromDisk.messages)) {
        chat = {
          ...fromDisk,
          messages: fromDisk.messages.filter(m =>
            !(m.role === 'assistant' && (!m.content || m.content.trim() === ''))
          )
        };
      }
    } catch (e) {
      console.warn('Не удалось перечитать чат с диска, используем snapshot:', e);
    }

    let modelConfig;
    if (selectedLocalModel && serverRunning) {
      modelConfig = {
        baseUrl: localModelUrl,
        modelName: selectedLocalModel.name,
        apiKey: ''
      };
    } else {
      const model = models.find(m => m.id === selectedModelId);
      if (!model) {
        showToast('⚠️ Модель не выбрана', 'warning');
        return;
      }
      modelConfig = model;
    }


    try {
      // 1) Определяем индекс последнего сообщения пользователя
      const lastUserIdx = (() => {
        for (let i = chat.messages.length - 1; i >= 0; i--) {
          if (chat.messages[i].role === 'user') return i;
        }
        return -1;
      })();

      // 2) Формируем сообщения.
      //    Картинку шлём ТОЛЬКО из последнего сообщения пользователя.
      //    Старые картинки заменяем на текстовую заглушку, чтобы не раздувать контекст.
      const messages = chat.messages.map((msg, idx) => {
        if (msg.role === 'user' && msg.image) {
          const isLatest = idx === lastUserIdx;
          if (isLatest) {
            const baseText = msg.content || 'Опиши что изображено на картинке';
            return {
              role: 'user',
              content: [
                { type: 'text', text: baseText },
                { type: 'image_url', image_url: { url: msg.image } }
              ]
            };
          }
          // Старая картинка — только текстовая заглушка, без base64
          const baseText = msg.content || '';
          return {
            role: 'user',
            content: `[Изображение было прикреплено ранее]${baseText ? '\n' + baseText : ''}`
          };
        }
        return { role: msg.role, content: msg.content };
      });

      // 3) hasImage = true, ТОЛЬКО если в последнем сообщении пользователя есть картинка
      const hasImage = lastUserIdx >= 0 && !!chat.messages[lastUserIdx]?.image;
      console.log('hasImage =', hasImage, 'lastUserIdx =', lastUserIdx);

      // 3) Собираем ВСЕ system-инструкции в ОДНО сообщение
      const systemParts = [];
      systemParts.push('Отвечай ВСЕГДА на русском языке, даже если анализируешь изображение или код. Не используй английский в ответе, если пользователь явно не попросил об этом.');

      if (settings.chatMode === 'reasoning') {
        systemParts.push('Разбери задачу пошагово, покажи ход мыслей, затем дай развёрнутый структурированный ответ.');
      } else {
        systemParts.push('Отвечай кратко и по делу, без длинных рассуждений.');
      }

      const expert = experts.find(e => e.id === selectedExpertId);
      if (expert) {
        systemParts.push(expert.systemPrompt);
      }

      if (hasImage) {
        systemParts.push('Опиши изображение и ответь на вопрос пользователя ИСКЛЮЧИТЕЛЬНО на русском языке. Ответ на английском недопустим. Весь текст ответа должен быть на русском.');
      }

      messages.unshift({ role: 'system', content: systemParts.join('\n\n') });

      const url = buildApiUrl(modelConfig.baseUrl, '/v1/chat/completions');

      // 4) Лог того, что реально уходит в модель
      console.log('📤 Отправляем в модель:', JSON.stringify(
        messages.map(m => ({
          role: m.role,
          preview: typeof m.content === 'string'
            ? (m.content.length > 120 ? m.content.slice(0, 120) + '…' : m.content)
            : '[vision content]'
        })),
        null,
        2
      ));

      // =========================================================
      // VISION-ЗАПРОС (без стриминга)
      // =========================================================
      if (hasImage) {
        console.log('🖼️ Vision-запрос');
        setIsStreaming(true);
        setStreamContent('');

        let result;
        try {
          result = await window.electronAPI.sendLLMRequest(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(modelConfig.apiKey ? { 'Authorization': `Bearer ${modelConfig.apiKey}` } : {})
            },
            body: JSON.stringify({
              model: modelConfig.modelName || 'local-model',
              messages,
              max_tokens: settings.maxTokens,
              temperature: settings.temperature,
              stream: false
            })
          });
        } finally {
          setIsStreaming(false);
        }

        if (!result.success || !result.data?.choices?.[0]?.message) {
          console.error('Vision-ошибка:', result.error || 'no message');
          showToast(`❌ Ошибка vision-запроса: ${result.error || 'пустой ответ'}`, 'error', 6000);
          return;
        }

        const msg = result.data.choices[0].message;
        const responseText = msg.content || msg.reasoning_content || '';

        if (!responseText) {
          console.warn('Пустой vision-ответ:', JSON.stringify(result.data).slice(0, 500));
          showToast('❌ Модель вернула пустой ответ', 'error');
          return;
        }

        const visionFinalChat = {
          ...chat,
          messages: [...chat.messages, {
            role: 'assistant',
            content: responseText,
            timestamp: new Date().toISOString()
          }],
          updatedAt: new Date().toISOString()
        };
        await window.electronAPI.saveFile(`chats/${visionFinalChat.id}.json`, visionFinalChat);
        setCurrentChat(prev => (prev?.id === visionFinalChat.id ? visionFinalChat : prev));
        await loadChats();
        return;
      }

      // =========================================================
      // ОБЫЧНЫЙ СТРИМИНГ
      // =========================================================
      console.log('📝 Обычный запрос со стримингом');

      setCurrentChat(prev => (prev?.id === chat.id ? { ...chat, updatedAt: new Date().toISOString() } : prev));
      setIsStreaming(true);
      setStreamContent('');

      const requestId = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      window.__activeRequestId = requestId;

      let timedOut = false;
      const streamTimeout = setTimeout(() => {
        if (window.__activeRequestId !== requestId) return;
        timedOut = true;
        console.warn('⚠️ Таймаут стриминга — принудительный выход');
        setIsStreaming(false);
        showToast('⚠️ Превышено время ожидания ответа', 'warning', 6000);
      }, 120000);

      let result;
      try {
        result = await window.electronAPI.sendLLMStreamRequest(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(modelConfig.apiKey ? { 'Authorization': `Bearer ${modelConfig.apiKey}` } : {})
          },
          body: JSON.stringify({
            model: modelConfig.modelName || 'local-model',
            messages,
            max_tokens: settings.maxTokens,
            temperature: settings.temperature,
            stream: true
          })
        });
      } finally {
        clearTimeout(streamTimeout);
        if (window.__activeRequestId === requestId) {
          window.__activeRequestId = null;
          setIsStreaming(false);
        }
      }

      if (timedOut) {
        setStreamContent('');
        return;
      }

      if (!result || !result.success) {
        const errText = result?.error || 'неизвестная ошибка';
        console.error('Ошибка стриминга:', errText);
        showToast(`❌ Ошибка: ${errText}`, 'error', 6000);

        const errorChat = {
          ...chat,
          messages: [...chat.messages, {
            role: 'assistant',
            content: `❌ Ошибка: ${errText}`,
            timestamp: new Date().toISOString()
          }],
          updatedAt: new Date().toISOString()
        };
        await window.electronAPI.saveFile(`chats/${errorChat.id}.json`, errorChat);
        setCurrentChat(prev => (prev?.id === errorChat.id ? errorChat : prev));
        await loadChats();
        return;
      }

      console.log('✅ Стриминг завершён. content length =', (result.content || '').length);

      // ▼▼▼ ПРАВКА 3.3 — защита от пустого ответа ▼▼▼
      if (!result.content || result.content.trim() === '') {
        console.warn('⚠️ Модель вернула пустой ответ. Проверьте, что llama-server отдаёт delta.content или delta.reasoning_content.');
        showToast('⚠️ Модель вернула пустой ответ. Возможно, это reasoning-модель — см. консоль.', 'warning', 6000);
        setStreamContent('');
        return;
      }
      // ▲▲▲ КОНЕЦ ПРАВКИ 3.3 ▲▲▲

      const finalChat = {
        ...chat,
        messages: [...chat.messages, {
          role: 'assistant',
          content: result.content,
          timestamp: new Date().toISOString()
        }],
        updatedAt: new Date().toISOString()
      };

      await window.electronAPI.saveFile(`chats/${finalChat.id}.json`, finalChat);
      setCurrentChat(prev => (prev?.id === finalChat.id ? finalChat : prev));
      setStreamContent('');
      await loadChats();

    } catch (error) {
      console.error('Ошибка отправки запроса:', error);
      showToast(`❌ Ошибка отправки запроса: ${error.message || error}`, 'error', 6000);
      window.__activeRequestId = null;
      setIsStreaming(false);
      setStreamContent('');
    }
  }

  async function generateChatTitle(messages) {
    const lastUserMessage = messages[messages.length - 1]?.content;
    if (!lastUserMessage) return 'Новый чат';

    let model;
    if (selectedLocalModel && serverRunning) {
      model = {
        baseUrl: localModelUrl,
        modelName: selectedLocalModel.name,
        apiKey: ''
      };
    } else {
      model = models.find(m => m.id === selectedModelId);
    }
    if (!model) return lastUserMessage.substring(0, 30);

    try {
      const titlePrompt = `Твоя задача — придумать короткое название для чата (3-5 слов) на основе первого сообщения пользователя.

ПРАВИЛА:
1. ОТВЕТЬ ТОЛЬКО названием, без кавычек, без пояснений, без рассуждений.
2. Никаких "Thinking Process" или "Step by step".
3. Название должно быть на русском языке.

Сообщение пользователя: "${lastUserMessage}"

Название:`;

      const url = buildApiUrl(model.baseUrl, '/v1/chat/completions');

      const result = await window.electronAPI.sendLLMRequest(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(model.apiKey ? { 'Authorization': `Bearer ${model.apiKey}` } : {})
        },
        body: JSON.stringify({
          model: model.modelName || 'local-model',
          messages: [{ role: 'user', content: titlePrompt }],
          max_tokens: 20,
          temperature: 0.3
        })
      });

      if (!result.success) {
        return lastUserMessage.substring(0, 30);
      }

      let generatedTitle = '';

      if (result.data?.choices && result.data.choices.length > 0) {
        const choice = result.data.choices[0];
        const msg = choice.message || {};
        generatedTitle = msg.content?.trim() || msg.reasoning_content?.trim() || '';
      } else if (result.data?.message?.content) {
        generatedTitle = result.data.message.content.trim();
      } else if (typeof result.data === 'string') {
        generatedTitle = result.data.trim();
      }

      if (!generatedTitle) {
        return lastUserMessage.substring(0, 30);
      }

      const cleanTitle = generatedTitle
        .replace(/^["'«»\-\s]+|["'«»\-\s]+$/g, '')
        .replace(/\n/g, ' ')
        .replace(/^(название[:\s]*)/i, '')
        .trim();

      return cleanTitle.substring(0, 50) || lastUserMessage.substring(0, 30);
    } catch (error) {
      console.error('Ошибка генерации названия:', error);
      return lastUserMessage.substring(0, 30);
    }
  }

  const [updateInfo, setUpdateInfo] = useState(null);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);

  async function checkForUpdates() {
    showToast('🔄 Проверка обновлений...', 'info', 2000);
    
    try {
      const result = await window.electronAPI.checkForUpdates();
      
      if (!result.success) {
        showToast(`❌ Ошибка: ${result.error}`, 'error', 6000);
        return;
      }
      
      if (!result.hasUpdate) {
        showToast(`✅ У вас последняя версия (${result.currentVersion})`, 'success');
        return;
      }
      
      // Показываем информацию об обновлении
      setUpdateInfo({
        currentVersion: result.currentVersion,
        latestVersion: result.latestVersion,
        releaseNotes: result.releaseNotes,
        downloadUrl: result.downloadUrl,
        fileName: result.fileName
      });
      
      showToast(`🎉 Доступна версия ${result.latestVersion}!`, 'success', 5000);
    } catch (error) {
      showToast('❌ Не удалось проверить обновления', 'error');
    }
  }

  async function handleDownloadUpdate() {
    if (!updateInfo || downloadingUpdate) return;
    
    setDownloadingUpdate(true);
    showToast('⬇️ Скачивание обновления...', 'info', 60000);
    
    try {
      const result = await window.electronAPI.downloadAndInstallUpdate(
        updateInfo.downloadUrl,
        updateInfo.fileName
      );
      
      if (!result.success) {
        showToast(`❌ Ошибка скачивания: ${result.error}`, 'error', 6000);
      }
      // Если успешно — приложение закроется и запустится установщик
    } catch (error) {
      showToast('❌ Ошибка установки', 'error');
    } finally {
      setDownloadingUpdate(false);
    }
  }

  function toggleSidebar() {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      setSidebarWidth(288);
    } else {
      setSidebarCollapsed(true);
      setSidebarWidth(48);
    }
  }

  function startEditingChat(chat) {
    setEditingChatId(chat.id);
    setEditingTitle(chat.title);
  }

  async function saveChatTitle(chatId) {
    if (!editingTitle.trim()) {
      setEditingChatId(null);
      return;
    }
    const chatInfo = chats.find(c => c.id === chatId);
    if (!chatInfo) return;

    const fullChat = await window.electronAPI.readFile(`chats/${chatInfo.filename}`);
    if (!fullChat) return;

    const updatedChat = {
      ...fullChat,
      title: editingTitle.trim(),
      updatedAt: new Date().toISOString()
    };

    await window.electronAPI.saveFile(`chats/${chatInfo.filename}`, updatedChat);
    setEditingChatId(null);
    await loadChats();
    if (currentChat?.id === chatId) setCurrentChat(updatedChat);
  }

  function toggleSelectMode() {
    setSelectMode(!selectMode);
    setSelectedChats([]);
  }

  function toggleChatSelection(chatId) {
    if (selectedChats.includes(chatId)) {
      setSelectedChats(selectedChats.filter(id => id !== chatId));
    } else {
      setSelectedChats([...selectedChats, chatId]);
    }
  }

  async function deleteSelectedChats() {
    if (selectedChats.length === 0) return;
    if (!confirm(`Удалить ${selectedChats.length} чат(ов)?`)) return;

    for (const chatId of selectedChats) {
      const chat = chats.find(c => c.id === chatId);
      if (chat) {
        try {
          await window.electronAPI.deleteFile(`chats/${chat.filename}`);
        } catch (e) {
          console.error(`Ошибка удаления ${chatId}:`, e);
        }
      }
    }

    if (selectedChats.includes(currentChat?.id)) {
      setCurrentChat(null);
    }

    setSelectMode(false);
    setSelectedChats([]);
    await loadChats();
    showToast(`🗑 Удалено чатов: ${selectedChats.length}`, 'info', 2000);
  }

  function selectAllChats() {
    if (selectedChats.length === filteredChats.length) {
      setSelectedChats([]);
    } else {
      setSelectedChats(filteredChats.map(c => c.id));
    }
  }

  async function handleAddModel() {
    if (!newModel.name.trim() || !newModel.baseUrl.trim()) {
      showToast('⚠️ Заполните название и URL', 'warning');
      return;
    }
    const updatedModels = [...models, { ...newModel, id: Date.now().toString() }];
    setModels(updatedModels);
    await window.electronAPI.saveFile('models.json', updatedModels);
    if (!selectedModelId) setSelectedModelId(updatedModels[0].id);
    setNewModel({ name: '', modelName: '', provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: '' });
    showToast('✅ Модель добавлена', 'success');
  }

  async function handleDeleteModel(id) {
    const updatedModels = models.filter(m => m.id !== id);
    setModels(updatedModels);
    await window.electronAPI.saveFile('models.json', updatedModels);
    if (selectedModelId === id) setSelectedModelId(updatedModels[0]?.id || '');
    showToast('🗑 Модель удалена', 'info', 2000);
  }

  async function testModelConnection(model) {
    showToast('🔄 Тестирование подключения...', 'info', 2000);
    const result = await window.electronAPI.testModelConnection(model.baseUrl, model.apiKey);

    if (result.success) {
      const modelCount = result.models.length;

      if (modelCount > 0) {
        const modelNames = result.models.map(m => m.id).join('\n');
        const shouldAdd = confirm(`✅ Найдено моделей: ${modelCount}\n\n${modelNames}\n\nДобавить все найденные модели в список?`);

        if (shouldAdd) {
          const newModels = result.models.map(m => ({
            id: Date.now().toString() + '_' + m.id,
            name: m.id,
            modelName: m.id,
            provider: 'local',
            baseUrl: model.baseUrl,
            apiKey: model.apiKey || ''
          }));

          const updatedModels = [...models, ...newModels];
          setModels(updatedModels);
          await window.electronAPI.saveFile('models.json', updatedModels);

          if (!selectedModelId && updatedModels.length > 0) {
            setSelectedModelId(updatedModels[0].id);
          }

          showToast(`✅ Добавлено моделей: ${modelCount}`, 'success');
        }
      } else {
        showToast('⚠️ Подключение работает, но модели не найдены', 'warning');
      }
    } else {
      showToast(`❌ Ошибка подключения: ${result.error}`, 'error', 6000);
    }
  }

  async function handleAddExpert() {
    if (!newExpert.name.trim() || !newExpert.systemPrompt.trim()) {
      showToast('⚠️ Заполните имя и промпт', 'warning');
      return;
    }
    const updatedExperts = [...experts, { ...newExpert, id: Date.now().toString() }];
    setExperts(updatedExperts);
    await window.electronAPI.saveFile('experts.json', updatedExperts);
    setNewExpert({ name: '', systemPrompt: '' });
    showToast('✅ Эксперт сохранён', 'success');
  }

  async function handleDeleteExpert(id) {
    const updatedExperts = experts.filter(e => e.id !== id);
    setExperts(updatedExperts);
    await window.electronAPI.saveFile('experts.json', updatedExperts);
    showToast('🗑 Эксперт удалён', 'info', 2000);
  }

  async function handleStartLocalServer(modelPath) {
    setServerLoading(true);
    showToast('🚀 Запуск сервера...', 'info', 2000);
    const result = await window.electronAPI.startLlamaServer(modelPath, {
      gpuLayers: settings.gpuLayers,
      cpuThreads: settings.cpuThreads,
      contextSize: settings.contextSize
    });
    setServerLoading(false);

    if (result.success) {
      setServerRunning(true);
      setLocalModelUrl(result.url);
      const model = localModels.find(m => m.path === modelPath);
      setSelectedLocalModel(model);

      let msg = `✅ Сервер запущен!\nМодель: ${result.modelName}`;
      if (result.autoNgl !== undefined) {
        msg += `\n🤖 Автоподбор: ${result.autoNgl} слоёв`;
        saveSettings({ gpuLayers: result.autoNgl });
      }
      showToast(msg, 'success', 5000);
    } else {
      showToast(`❌ ${result.error}`, 'error', 6000);
    }
  }

  async function handleStopLocalServer() {
    await window.electronAPI.stopLlamaServer();
    setServerRunning(false);
    setSelectedLocalModel(null);
    showToast('⏹ Сервер остановлен', 'info', 2000);
  }

  async function handleExportChat() {
    if (!currentChat) return;
    const result = await window.electronAPI.exportChatMarkdown(currentChat);
    if (result.success) {
      showToast(`✅ Чат экспортирован!\n${result.path}`, 'success', 5000);
    }
  }

  function handleImageSelect(e) {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setAttachedImage(reader.result);
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  }

  function clearAttachedImage() {
    setAttachedImage(null);
  }

  function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function getChatsByDate(chatsList) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const weekAgo = new Date(today);
    weekAgo.setDate(weekAgo.getDate() - 7);

    const groups = { today: [], yesterday: [], week: [], earlier: [] };

    chatsList.forEach(chat => {
      const chatDate = new Date(chat.updatedAt);
      if (chatDate >= today) groups.today.push(chat);
      else if (chatDate >= yesterday) groups.yesterday.push(chat);
      else if (chatDate >= weekAgo) groups.week.push(chat);
      else groups.earlier.push(chat);
    });

    return groups;
  }

  function renderMarkdown(text) {
    if (!text) return '';

    let html = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (match, lang, code) => {
      return `<pre style="background:#0d1117;padding:0.75rem;border-radius:0.375rem;overflow-x:auto;margin:0.5rem 0;font-size:0.85rem;"><code>${code.trim()}</code></pre>`;
    });

    html = html.replace(/`([^`]+)`/g, '<code style="background:#374151;padding:0.125rem 0.375rem;border-radius:0.25rem;font-size:0.85em;">$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    html = html.replace(/^### (.+)$/gm, '<h4 style="margin:0.75rem 0 0.5rem 0;font-size:1em;">$1</h4>');
    html = html.replace(/^## (.+)$/gm, '<h3 style="margin:0.75rem 0 0.5rem 0;font-size:1.1em;">$1</h3>');
    html = html.replace(/^# (.+)$/gm, '<h2 style="margin:0.75rem 0 0.5rem 0;font-size:1.2em;">$1</h2>');
    html = html.replace(/^- (.+)$/gm, '<div style="margin-left:1rem;margin-bottom:0.25rem;">• $1</div>');
    html = html.replace(/^\d+\. (.+)$/gm, '<div style="margin-left:1rem;margin-bottom:0.25rem;">$1</div>');
    html = html.replace(/\n\n/g, '</p><p style="margin-bottom:0.5rem;">');
    html = html.replace(/\n/g, '<br/>');

    return `<div>${html}</div>`;
  }

  const filteredChats = chats.filter(c =>
    c.title.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const currentModel = models.find(m => m.id === selectedModelId);
  const currentExpert = experts.find(e => e.id === selectedExpertId);
  const chatsByDate = getChatsByDate(filteredChats);

  const sectionTitleStyle = {
    fontSize: '10px',
    fontWeight: '600',
    color: '#6b7280',
    textTransform: 'uppercase',
    letterSpacing: '1px',
    padding: '0 0.75rem',
    marginBottom: '0.5rem',
    marginTop: '0.75rem'
  };

  const groupTitleStyle = {
    fontSize: '11px',
    fontWeight: '600',
    color: '#9ca3af',
    padding: '0.5rem 0.75rem 0.25rem 0.75rem',
    marginTop: '0.5rem'
  };

  const fontSizeMap = {
    small: '0.85rem',
    medium: '0.95rem',
    large: '1.1rem'
  };

  const toastColors = {
    success: { bg: '#064e3b', border: '#10b981', text: '#6ee7b7' },
    error: { bg: '#7f1d1d', border: '#ef4444', text: '#fca5a5' },
    warning: { bg: '#78350f', border: '#f59e0b', text: '#fcd34d' },
    info: { bg: '#1e3a8a', border: '#3b82f6', text: '#93c5fd' }
  };

  if (!dataFolder) {
    return (
      <div style={{ display: 'flex', height: '100vh', backgroundColor: '#111827', color: '#f3f4f6', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: '2.5rem', fontWeight: 'bold', marginBottom: '0.5rem', letterSpacing: '2px' }}>CHAT-MAX</h1>
          <p style={{ color: '#9ca3af', marginBottom: '1.5rem' }}>Выберите папку для хранения чатов</p>
          <button onClick={handleSelectFolder} style={{ backgroundColor: '#2563eb', color: 'white', padding: '0.75rem 1.5rem', borderRadius: '0.5rem', border: 'none', fontSize: '1rem' }}>
            📁 Выбрать папку
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', height: '100vh', backgroundColor: '#111827', color: '#f3f4f6', overflow: 'hidden', position: 'relative' }}>

      {/* TOAST-УВЕДОМЛЕНИЯ */}
      <div style={{ position: 'fixed', top: '1rem', right: '1rem', zIndex: 1000, display: 'flex', flexDirection: 'column', gap: '0.5rem', maxWidth: '400px' }}>
        {toasts.map(toast => (
          <div key={toast.id} className={toast.exiting ? 'toast-exit' : 'toast-enter'} style={{
            backgroundColor: toastColors[toast.type].bg,
            border: `1px solid ${toastColors[toast.type].border}`,
            color: toastColors[toast.type].text,
            padding: '0.75rem 1rem',
            borderRadius: '0.5rem',
            fontSize: '0.875rem',
            boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
            whiteSpace: 'pre-wrap'
          }}>
            {toast.message}
          </div>
        ))}
      </div>

      {/* ЛЕВАЯ ПАНЕЛЬ */}
      <aside style={{
        width: sidebarWidth,
        backgroundColor: '#1f2937',
        borderRight: '1px solid #374151',
        display: 'flex',
        flexDirection: 'column',
        transition: 'width 0.3s ease',
        overflow: 'hidden',
        flexShrink: 0
      }}>
        {!sidebarCollapsed && (
          <>
            <div style={{ padding: '1rem 0.75rem 0.75rem 0.75rem', borderBottom: '1px solid #374151', textAlign: 'center' }}>
              <div style={{
                fontSize: '1.25rem',
                fontWeight: '700',
                letterSpacing: '3px',
                background: 'linear-gradient(90deg, #60a5fa, #a78bfa)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                fontFamily: 'Arial, sans-serif'
              }}>
                CHAT-MAX
              </div>
            </div>

            <div style={{ padding: '0.75rem', borderBottom: '1px solid #374151', display: 'flex', gap: '0.5rem' }}>
              <button onClick={handleNewChat} style={{ flex: 1, backgroundColor: '#2563eb', color: 'white', padding: '0.5rem', borderRadius: '0.5rem', border: 'none', fontWeight: '500', fontSize: '0.875rem' }}>
                + Новый чат
              </button>
              <button onClick={toggleSelectMode} style={{
                backgroundColor: selectMode ? '#dc2626' : '#374151',
                color: 'white',
                padding: '0.5rem 0.75rem',
                borderRadius: '0.5rem',
                border: 'none',
                fontSize: '0.875rem'
              }} title={selectMode ? 'Отменить выбор' : 'Выбрать несколько'}>
                {selectMode ? '✕' : '☑'}
              </button>
            </div>

            {selectMode && (
              <div style={{
                padding: '0.5rem 0.75rem',
                borderBottom: '1px solid #374151',
                backgroundColor: '#374151',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center'
              }}>
                <button onClick={selectAllChats} style={{
                  backgroundColor: 'transparent',
                  color: '#60a5fa',
                  border: 'none',
                  fontSize: '0.75rem',
                  cursor: 'pointer'
                }}>
                  {selectedChats.length === filteredChats.length ? 'Снять все' : 'Выбрать все'}
                </button>
                <span style={{ fontSize: '0.75rem', color: '#9ca3af' }}>
                  {selectedChats.length} выбрано
                </span>
                <button onClick={deleteSelectedChats} disabled={selectedChats.length === 0} style={{
                  backgroundColor: selectedChats.length > 0 ? '#dc2626' : '#4b5563',
                  color: 'white',
                  border: 'none',
                  padding: '0.25rem 0.5rem',
                  borderRadius: '0.25rem',
                  fontSize: '0.75rem',
                  cursor: selectedChats.length > 0 ? 'pointer' : 'not-allowed'
                }}>
                  🗑 Удалить
                </button>
              </div>
            )}

            <div style={{ padding: '0.75rem 0.75rem 0 0.75rem' }}>
              <input type="text" placeholder="Поиск по чатам... (Ctrl+F)" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                style={{ width: '100%', backgroundColor: '#374151', color: '#e5e7eb', padding: '0.5rem 0.75rem', borderRadius: '0.375rem', border: '1px solid #4b5563', fontSize: '0.875rem' }} />
            </div>

            <div style={sectionTitleStyle}>ЧАТЫ</div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '0 0.5rem' }}>
              {Object.entries(chatsByDate).map(([group, groupChats]) => {
                if (groupChats.length === 0) return null;
                const titles = { today: 'Сегодня', yesterday: 'Вчера', week: 'Последние 7 дней', earlier: 'Ранее' };
                return (
                  <div key={group}>
                    <div style={groupTitleStyle}>{titles[group]}</div>
                    {groupChats.map(chat => (
                      <div key={chat.id}
                        style={{
                          padding: '0.5rem',
                          borderRadius: '0.375rem',
                          cursor: 'pointer',
                          marginBottom: '0.125rem',
                          backgroundColor: currentChat?.id === chat.id ? '#374151' : (selectedChats.includes(chat.id) ? '#1e40af' : 'transparent'),
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          border: selectedChats.includes(chat.id) ? '1px solid #3b82f6' : '1px solid transparent'
                        }}
                        onMouseEnter={(e) => { if (!selectedChats.includes(chat.id)) e.currentTarget.style.backgroundColor = '#374151'; }}
                        onMouseLeave={(e) => { if (!selectedChats.includes(chat.id)) e.currentTarget.style.backgroundColor = currentChat?.id === chat.id ? '#374151' : 'transparent'; }}>

                        {selectMode && (
                          <input type="checkbox" checked={selectedChats.includes(chat.id)} onChange={() => toggleChatSelection(chat.id)} onClick={(e) => e.stopPropagation()} style={{ marginRight: '0.5rem', cursor: 'pointer' }} />
                        )}

                        <div onClick={() => { if (selectMode) toggleChatSelection(chat.id); else handleLoadChat(chat); }} style={{ flex: 1, overflow: 'hidden', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          {editingChatId === chat.id ? (
                            <input value={editingTitle} onChange={(e) => setEditingTitle(e.target.value)} onBlur={() => saveChatTitle(chat.id)} onKeyDown={(e) => { if (e.key === 'Enter') saveChatTitle(chat.id); if (e.key === 'Escape') setEditingChatId(null); }} onClick={(e) => e.stopPropagation()} autoFocus style={{ width: '100%', backgroundColor: '#374151', color: '#f3f4f6', padding: '0.25rem', borderRadius: '0.25rem', border: '1px solid #4b5563', fontSize: '0.875rem' }} />
                          ) : (
                            <>
                              {isGeneratingTitle && currentChat?.id === chat.id && (
                                <span style={{ fontSize: '0.75rem', color: '#60a5fa', animation: 'blink 1s infinite' }}>✏️</span>
                              )}
                              <p style={{ fontSize: '0.875rem', fontWeight: '500', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: 0, flex: 1 }}>
                                {chat.title}
                              </p>
                            </>
                          )}
                        </div>

                        {!selectMode && (
                          <button onClick={(e) => { e.stopPropagation(); handleDeleteChat(chat.id); }} style={{ color: '#ef4444', background: 'none', border: 'none', fontSize: '1rem', padding: '0.25rem 0.5rem', marginLeft: '0.5rem' }} title="Удалить чат">🗑</button>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
              {filteredChats.length === 0 && (
                <p style={{ fontSize: '0.75rem', color: '#6b7280', textAlign: 'center', padding: '1rem' }}>
                  {chats.length === 0 ? 'Нет чатов' : 'Ничего не найдено'}
                </p>
              )}
            </div>

            <div style={sectionTitleStyle}>МОДЕЛЬ</div>
            <div style={{ padding: '0 0.75rem' }}>
              <div onClick={() => setActiveModal('model_selector')} style={{
                backgroundColor: '#374151', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563',
                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem'
              }}>
                <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: selectedLocalModel && serverRunning ? '#10b981' : (selectedModelId ? '#3b82f6' : '#ef4444'), flexShrink: 0 }}></div>
                <div style={{ overflow: 'hidden', flex: 1 }}>
                  <p style={{ fontSize: '0.875rem', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {selectedLocalModel && serverRunning ? selectedLocalModel.name : (currentModel ? currentModel.name : 'Не выбрана')}
                  </p>
                  <p style={{ fontSize: '0.7rem', color: '#9ca3af', margin: '0.25rem 0 0 0' }}>
                    {selectedLocalModel && serverRunning ? 'Локальная' : (selectedModelId ? 'Онлайн' : 'Нажмите для выбора')}
                  </p>
                </div>
              </div>
            </div>

            <div style={sectionTitleStyle}>ЭКСПЕРТ</div>
            <div style={{ padding: '0 0.75rem' }}>
              <select value={selectedExpertId} onChange={(e) => setSelectedExpertId(e.target.value)} style={{ width: '100%', backgroundColor: '#374151', color: '#e5e7eb', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563', marginBottom: '0.75rem', fontSize: '0.875rem' }}>
                <option value="">-- Выберите эксперта --</option>
                {experts.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </div>

            <div style={{ padding: '0 0.75rem 0.75rem 0.75rem', borderTop: '1px solid #374151', marginTop: '0.5rem' }}>
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                <button onClick={() => setActiveModal('experts')} style={{ flex: 1, backgroundColor: '#374151', color: '#e5e7eb', padding: '0.375rem', borderRadius: '0.375rem', border: 'none', fontSize: '0.875rem' }}>🧠 Эксперты</button>
                <button onClick={() => setActiveModal('settings')} style={{ flex: 1, backgroundColor: '#374151', color: '#e5e7eb', padding: '0.375rem', borderRadius: '0.375rem', border: 'none', fontSize: '0.875rem' }}>⚙️ API</button>
              </div>
              <button onClick={() => setActiveModal('settings_general')} style={{ width: '100%', backgroundColor: '#374151', color: '#e5e7eb', padding: '0.375rem', borderRadius: '0.375rem', border: 'none', fontSize: '0.875rem', marginTop: '0.5rem' }}>
                ⚙️ Настройки
              </button>
            </div>
          </>
        )}

        <button onClick={toggleSidebar} style={{
          position: 'absolute', left: sidebarWidth - 24, top: '50%', transform: 'translateY(-50%)',
          backgroundColor: '#374151', color: '#e5e7eb', border: '1px solid #4b5563',
          borderRadius: '0 0.375rem 0.375rem 0', width: '24px', height: '48px',
          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', zIndex: 10
        }} title={sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}>
          {sidebarCollapsed ? '▶' : '◀'}
        </button>
      </aside>

      {/* ПРАВАЯ ЧАСТЬ */}
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', backgroundColor: '#111827', minWidth: 0 }}>
        <header style={{ height: '56px', borderBottom: '1px solid #374151', display: 'flex', alignItems: 'center', padding: '0 1.5rem', justifyContent: 'space-between', flexShrink: 0 }}>
          <h2 style={{ fontSize: '1.125rem', fontWeight: '600', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
            {currentChat ? currentChat.title : 'Выберите или создайте чат'}
          </h2>
          <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
            {currentExpert && <span style={{ fontSize: '0.75rem', backgroundColor: '#581c87', color: '#d8b4fe', padding: '0.25rem 0.5rem', borderRadius: '9999px' }}>🧠 {currentExpert.name}</span>}
            {currentChat && currentChat.messages?.length > 0 && (
              <button onClick={handleExportChat} style={{ backgroundColor: '#374151', color: '#e5e7eb', border: 'none', padding: '0.25rem 0.5rem', borderRadius: '0.375rem', fontSize: '0.75rem', cursor: 'pointer' }}>📥 MD</button>
            )}
          </div>
        </header>

        <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem' }}>
          {currentChat ? (
            <>
              {(currentChat.messages?.length || 0) > 0 ? (
                <>
                  {currentChat.messages.map((msg, idx) => (
                    <div key={idx} style={{ display: 'flex', justifyContent: msg.role === 'user' ? 'flex-end' : 'flex-start', marginBottom: '1rem' }}>
                      <div style={{
                        padding: '0.75rem 1rem', borderRadius: '1rem', maxWidth: '75%',
                        backgroundColor: msg.role === 'user' ? '#2563eb' : '#1f2937',
                        color: msg.role === 'user' ? 'white' : '#f3f4f6',
                        border: msg.role === 'user' ? 'none' : '1px solid #374151',
                        lineHeight: '1.6', fontSize: fontSizeMap[settings.fontSize], position: 'relative'
                      }}>
                        {msg.image && (
                          <img 
                            src={msg.image} 
                            alt="Attached" 
                            style={{ 
                              maxWidth: '100%', 
                              maxHeight: '300px', 
                              borderRadius: '0.5rem', 
                              marginBottom: msg.content ? '0.5rem' : '0',
                              display: 'block'
                            }} 
                          />
                        )}
                        {msg.role === 'assistant' ? (
                          <div dangerouslySetInnerHTML={{ __html: renderMarkdown(msg.content) }} />
                        ) : (
                          msg.content
                        )}
                      </div>
                    </div>
                  ))}
                  
                  {/* Стрим отображается отдельным блоком */}
                  {isStreaming && (
                    <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: '1rem' }}>
                      <div style={{
                        padding: '0.75rem 1rem', borderRadius: '1rem', maxWidth: '75%',
                        backgroundColor: '#1f2937', color: '#f3f4f6',
                        border: '1px solid #374151', lineHeight: '1.6',
                        fontSize: fontSizeMap[settings.fontSize]
                      }}>
                        <div dangerouslySetInnerHTML={{ __html: renderMarkdown(streamContent || '…') }} />
                        <span style={{
                          display: 'inline-block', width: '8px', height: '16px',
                          backgroundColor: '#60a5fa', marginLeft: '4px',
                          animation: 'blink 1s infinite', verticalAlign: 'middle'
                        }}></span>
                      </div>
                    </div>
                  )}
                  
                  {isStreaming && <div ref={chatEndRef} style={{ height: '1px' }}></div>}
                </>
              ) : (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#6b7280', fontSize: '0.9rem' }}>
                  Напишите первое сообщение, чтобы начать чат
                </div>
              )}
            </>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#6b7280', fontSize: '0.9rem' }}>
              Выберите чат из списка слева или создайте новый
            </div>
          )}
        </div>

        <div style={{ padding: '1rem', borderTop: '1px solid #374151', backgroundColor: '#1f2937', flexShrink: 0 }}>
          <div style={{ maxWidth: '56rem', margin: '0 auto', display: 'flex', gap: '0.5rem', alignItems: 'flex-end' }}>
            <input type="file" ref={fileInputRef} accept="image/*" style={{ display: 'none' }} onChange={handleImageSelect} />
            <button 
              onClick={() => fileInputRef.current.click()} 
              style={{
                backgroundColor: attachedImage ? '#059669' : '#374151',
                color: '#e5e7eb',
                border: '1px solid #4b5563',
                padding: '0.75rem',
                borderRadius: '0.75rem',
                fontSize: '1.1rem',
                cursor: 'pointer',
                position: 'relative'
              }} 
              title="Прикрепить изображение (или нажмите Ctrl+V)"
            >
              📎
              {attachedImage && (
                <span style={{
                  position: 'absolute', top: '-5px', right: '-5px',
                  backgroundColor: '#ef4444', color: 'white', borderRadius: '50%',
                  width: '18px', height: '18px', fontSize: '0.7rem',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', border: '1px solid #1f2937'
                }} onClick={(e) => { e.stopPropagation(); clearAttachedImage(); }}>✕</span>
              )}
            </button>
            <button onClick={() => setActiveModal('chat_mode')} style={{
              backgroundColor: settings.chatMode === 'reasoning' ? '#7c3aed' : '#374151',
              color: '#e5e7eb', border: '1px solid #4b5563',
              padding: '0.75rem', borderRadius: '0.75rem', fontSize: '1.1rem', cursor: 'pointer'
            }} title={settings.chatMode === 'reasoning' ? 'Режим: Развёрнутый' : 'Режим: Краткий'}>💭</button>
            <textarea placeholder="Напишите сообщение... (Enter — отправить, Shift+Enter — перенос)" value={message} onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendMessage(); } }}
              rows="1" style={{ flex: 1, backgroundColor: '#374151', color: '#f3f4f6', padding: '0.75rem', borderRadius: '0.75rem', border: '1px solid #4b5563', resize: 'none', fontSize: '0.9rem' }}></textarea>
            <button onClick={handleSendMessage} disabled={isStreaming} style={{
              backgroundColor: isStreaming ? '#4b5563' : '#2563eb', color: 'white',
              padding: '0.75rem 1rem', borderRadius: '0.75rem', border: 'none',
              fontSize: '1.1rem', cursor: isStreaming ? 'not-allowed' : 'pointer', opacity: isStreaming ? 0.6 : 1
            }} title={isStreaming ? 'Модель печатает...' : 'Отправить (Ctrl+Enter)'}>
              {isStreaming ? '⏳' : '➤'}
            </button>
          </div>
        </div>
      </main>

      {/* МОДАЛКА: ВЫБОР МОДЕЛИ */}
      {activeModal === 'model_selector' && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ backgroundColor: '#1f2937', borderRadius: '0.5rem', padding: '1.5rem', width: '100%', maxWidth: '500px', maxHeight: '90vh', overflowY: 'auto', border: '1px solid #374151' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>Выбор модели</h3>
              <button onClick={() => setActiveModal(null)} style={{ color: '#9ca3af', fontSize: '1.5rem', background: 'none', border: 'none' }}>×</button>
            </div>

            {serverRunning && selectedLocalModel && (
              <div style={{ marginBottom: '1rem' }}>
                <p style={sectionTitleStyle}>ЛОКАЛЬНАЯ (АКТИВНА)</p>
                <div onClick={() => { setSelectedLocalModel(null); setActiveModal(null); }} style={{
                  backgroundColor: '#064e3b', padding: '0.75rem', borderRadius: '0.375rem', border: '1px solid #10b981',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.5rem'
                }}>
                  <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#10b981' }}></div>
                  <div style={{ flex: 1, overflow: 'hidden' }}>
                    <p style={{ margin: 0, fontSize: '0.875rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{selectedLocalModel.name}</p>
                    <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.7rem', color: '#6ee7b7' }}>Локальная • Запущена</p>
                  </div>
                </div>
              </div>
            )}

            {localModels.length > 0 && (
              <div style={{ marginBottom: '1rem' }}>
                <p style={sectionTitleStyle}>ЛОКАЛЬНЫЕ МОДЕЛИ</p>
                {localModels.map(m => (
                  <div key={m.path} onClick={() => { if (!serverRunning || selectedLocalModel?.path !== m.path) { handleStartLocalServer(m.path); setActiveModal(null); } }} style={{
                    backgroundColor: '#374151', padding: '0.75rem', borderRadius: '0.375rem', marginBottom: '0.5rem',
                    cursor: 'pointer', border: selectedLocalModel?.path === m.path && serverRunning ? '1px solid #10b981' : '1px solid transparent'
                  }}>
                    <p style={{ margin: 0, fontSize: '0.875rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</p>
                    <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.7rem', color: '#9ca3af' }}>{formatFileSize(m.size)}</p>
                  </div>
                ))}
              </div>
            )}

            {models.length > 0 && (
              <div>
                <p style={sectionTitleStyle}>ОНЛАЙН МОДЕЛИ</p>
                {models.map(m => (
                  <div key={m.id} onClick={() => { setSelectedLocalModel(null); setSelectedModelId(m.id); setActiveModal(null); }} style={{
                    backgroundColor: selectedModelId === m.id ? '#1e40af' : '#374151',
                    padding: '0.75rem', borderRadius: '0.375rem', marginBottom: '0.5rem',
                    cursor: 'pointer', border: selectedModelId === m.id ? '1px solid #3b82f6' : '1px solid transparent'
                  }}>
                    <p style={{ margin: 0, fontSize: '0.875rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</p>
                    <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.7rem', color: '#9ca3af' }}>{m.provider} • {m.baseUrl}</p>
                  </div>
                ))}
              </div>
            )}

            {localModels.length === 0 && models.length === 0 && (
              <p style={{ color: '#6b7280', fontSize: '0.875rem', textAlign: 'center', padding: '1rem' }}>
                Нет доступных моделей
              </p>
            )}
          </div>
        </div>
      )}

      {/* МОДАЛКА: РЕЖИМ ЧАТА */}
      {activeModal === 'chat_mode' && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ backgroundColor: '#1f2937', borderRadius: '0.5rem', padding: '1.5rem', width: '100%', maxWidth: '400px', border: '1px solid #374151' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>💭 Режим ответа</h3>
              <button onClick={() => setActiveModal(null)} style={{ color: '#9ca3af', fontSize: '1.5rem', background: 'none', border: 'none' }}>×</button>
            </div>

            <p style={{ fontSize: '0.875rem', color: '#9ca3af', marginBottom: '1rem' }}>Выберите стиль ответа модели</p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <button onClick={() => { saveSettings({ chatMode: 'normal' }); setActiveModal(null); }} style={{
                backgroundColor: settings.chatMode === 'normal' ? '#2563eb' : '#374151', color: 'white',
                border: settings.chatMode === 'normal' ? '1px solid #60a5fa' : '1px solid #4b5563',
                padding: '0.75rem', borderRadius: '0.375rem', cursor: 'pointer', textAlign: 'left'
              }}>
                <div style={{ fontWeight: '600', marginBottom: '0.25rem' }}>⚡ Краткий</div>
                <div style={{ fontSize: '0.75rem', opacity: 0.8 }}>Отвечай прямо и по делу</div>
              </button>
              <button onClick={() => { saveSettings({ chatMode: 'reasoning' }); setActiveModal(null); }} style={{
                backgroundColor: settings.chatMode === 'reasoning' ? '#7c3aed' : '#374151', color: 'white',
                border: settings.chatMode === 'reasoning' ? '1px solid #a78bfa' : '1px solid #4b5563',
                padding: '0.75rem', borderRadius: '0.375rem', cursor: 'pointer', textAlign: 'left'
              }}>
                <div style={{ fontWeight: '600', marginBottom: '0.25rem' }}>🧠 Развёрнутый</div>
                <div style={{ fontSize: '0.75rem', opacity: 0.8 }}>Разбери задачу пошагово</div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* МОДАЛКА: ЛОКАЛЬНЫЕ МОДЕЛИ */}
      {activeModal === 'local' && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ backgroundColor: '#1f2937', borderRadius: '0.5rem', padding: '1.5rem', width: '100%', maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', border: '1px solid #374151' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>🖥️ Локальные модели</h3>
              <button onClick={() => setActiveModal(null)} style={{ color: '#9ca3af', fontSize: '1.5rem', background: 'none', border: 'none' }}>×</button>
            </div>

            <div style={{ padding: '0.75rem', borderRadius: '0.375rem', marginBottom: '1rem', backgroundColor: serverRunning ? '#064e3b' : '#1f2937', border: `1px solid ${serverRunning ? '#10b981' : '#4b5563'}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: serverRunning ? '#10b981' : '#6b7280' }}></div>
                <span style={{ fontSize: '0.875rem', color: serverRunning ? '#6ee7b7' : '#9ca3af' }}>
                  {serverRunning ? 'Сервер запущен' : 'Сервер остановлен'}
                </span>
              </div>
              {serverRunning && selectedLocalModel && (
                <p style={{ fontSize: '0.75rem', color: '#6ee7b7', margin: '0.5rem 0 0 0' }}>Модель: {selectedLocalModel.name}</p>
              )}
            </div>

            <button onClick={handleSelectModelsFolder} style={{ width: '100%', backgroundColor: '#2563eb', color: 'white', padding: '0.5rem', borderRadius: '0.375rem', border: 'none', marginBottom: '1rem', fontWeight: '500' }}>
              📁 Выбрать папку с моделями
            </button>

            <div>
              {localModels.length === 0 ? (
                <p style={{ color: '#6b7280', fontSize: '0.875rem', textAlign: 'center', padding: '1rem' }}>В папке не найдено .gguf файлов</p>
              ) : (
                localModels.map(m => (
                  <div key={m.path} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#374151', padding: '0.75rem', borderRadius: '0.375rem', marginBottom: '0.5rem' }}>
                    <div style={{ overflow: 'hidden', flex: 1 }}>
                      <p style={{ fontWeight: '500', margin: 0, fontSize: '0.875rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</p>
                      <p style={{ fontSize: '0.75rem', color: '#9ca3af', margin: '0.25rem 0 0 0' }}>{formatFileSize(m.size)}</p>
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0, marginLeft: '0.5rem' }}>
                      {serverRunning && selectedLocalModel?.path === m.path ? (
                        <span style={{ color: '#10b981', fontSize: '0.75rem', padding: '0.25rem 0.5rem' }}>✓ Активна</span>
                      ) : (
                        <button onClick={() => handleStartLocalServer(m.path)} disabled={serverLoading} style={{
                          backgroundColor: serverLoading ? '#4b5563' : '#059669', color: 'white', border: 'none',
                          padding: '0.25rem 0.75rem', borderRadius: '0.25rem', fontSize: '0.75rem',
                          cursor: serverLoading ? 'not-allowed' : 'pointer'
                        }}>
                          {serverLoading ? 'Загрузка...' : 'Запустить'}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {serverRunning && (
              <button onClick={handleStopLocalServer} style={{ width: '100%', backgroundColor: '#dc2626', color: 'white', padding: '0.5rem', borderRadius: '0.375rem', border: 'none', marginTop: '1rem', fontWeight: '500' }}>
                ⏹ Остановить сервер
              </button>
            )}
          </div>
        </div>
      )}

      {/* МОДАЛКА: НАСТРОЙКИ API */}
      {activeModal === 'settings' && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ backgroundColor: '#1f2937', borderRadius: '0.5rem', padding: '1.5rem', width: '100%', maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', border: '1px solid #374151' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>⚙️ Онлайн модели (API)</h3>
              <button onClick={() => setActiveModal(null)} style={{ color: '#9ca3af', fontSize: '1.5rem', background: 'none', border: 'none' }}>×</button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1.5rem' }}>
              <input placeholder="Название (напр. GPT-4o)" value={newModel.name} onChange={e => setNewModel({ ...newModel, name: e.target.value })} style={{ backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563' }} />
              <input placeholder="Имя модели (напр. gpt-4o)" value={newModel.modelName} onChange={e => setNewModel({ ...newModel, modelName: e.target.value })} style={{ backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563' }} />
              <select value={newModel.provider} onChange={e => setNewModel({ ...newModel, provider: e.target.value })} style={{ backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563' }}>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="deepseek">DeepSeek</option>
                <option value="custom">Другой провайдер</option>
              </select>
              <input placeholder="URL API" value={newModel.baseUrl} onChange={e => setNewModel({ ...newModel, baseUrl: e.target.value })} style={{ backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563' }} />
              <input placeholder="API Ключ" value={newModel.apiKey} onChange={e => setNewModel({ ...newModel, apiKey: e.target.value })} style={{ gridColumn: 'span 2', backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563' }} />
              <button onClick={handleAddModel} style={{ gridColumn: 'span 2', backgroundColor: '#059669', color: 'white', padding: '0.5rem', borderRadius: '0.375rem', border: 'none', fontWeight: '500' }}>Добавить модель</button>
            </div>

            <div>
              {models.map(m => (
                <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#374151', padding: '0.75rem', borderRadius: '0.375rem', marginBottom: '0.5rem' }}>
                  <div style={{ overflow: 'hidden', flex: 1 }}>
                    <p style={{ fontWeight: '500', marginBottom: '0.25rem', margin: 0 }}>{m.name} <span style={{ fontSize: '0.75rem', color: '#9ca3af' }}>({m.provider})</span></p>
                    <p style={{ fontSize: '0.75rem', color: '#9ca3af', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: 0 }}>{m.baseUrl}</p>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
                    <button onClick={() => testModelConnection(m)} style={{ backgroundColor: '#2563eb', color: 'white', border: 'none', padding: '0.25rem 0.5rem', borderRadius: '0.25rem', fontSize: '0.75rem', cursor: 'pointer' }}>Тест</button>
                    <button onClick={() => handleDeleteModel(m.id)} style={{ color: '#ef4444', background: 'none', border: 'none', fontSize: '0.875rem' }}>Удалить</button>
                  </div>
                </div>
              ))}
              {models.length === 0 && <p style={{ color: '#6b7280', fontSize: '0.875rem', textAlign: 'center' }}>Модели не добавлены</p>}
            </div>
          </div>
        </div>
      )}

      {/* МОДАЛКА: ЭКСПЕРТЫ */}
      {activeModal === 'experts' && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ backgroundColor: '#1f2937', borderRadius: '0.5rem', padding: '1.5rem', width: '100%', maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', border: '1px solid #374151' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>🧠 Эксперты (Системные промпты)</h3>
              <button onClick={() => setActiveModal(null)} style={{ color: '#9ca3af', fontSize: '1.5rem', background: 'none', border: 'none' }}>×</button>
            </div>

            <div style={{ marginBottom: '1.5rem' }}>
              <input placeholder="Имя эксперта" value={newExpert.name} onChange={e => setNewExpert({ ...newExpert, name: e.target.value })} style={{ width: '100%', backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563', marginBottom: '0.75rem' }} />
              <textarea placeholder="Системный промпт" value={newExpert.systemPrompt} onChange={e => setNewExpert({ ...newExpert, systemPrompt: e.target.value })} rows="4" style={{ width: '100%', backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563', resize: 'none', marginBottom: '0.75rem' }}></textarea>
              <button onClick={handleAddExpert} style={{ width: '100%', backgroundColor: '#059669', color: 'white', padding: '0.5rem', borderRadius: '0.375rem', border: 'none', fontWeight: '500' }}>Сохранить эксперта</button>
            </div>

            <div>
              {experts.map(e => (
                <div key={e.id} style={{ backgroundColor: '#374151', padding: '0.75rem', borderRadius: '0.375rem', marginBottom: '0.5rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                    <p style={{ fontWeight: '500', margin: 0 }}>{e.name}</p>
                    <button onClick={() => handleDeleteExpert(e.id)} style={{ color: '#ef4444', background: 'none', border: 'none', fontSize: '0.875rem' }}>Удалить</button>
                  </div>
                  <p style={{ fontSize: '0.75rem', color: '#9ca3af', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: 0 }}>{e.systemPrompt}</p>
                </div>
              ))}
              {experts.length === 0 && <p style={{ color: '#6b7280', fontSize: '0.875rem', textAlign: 'center' }}>Эксперты не созданы</p>}
            </div>
          </div>
        </div>
      )}

      {/* МОДАЛКА: ОБЩИЕ НАСТРОЙКИ */}
      {activeModal === 'settings_general' && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ backgroundColor: '#1f2937', borderRadius: '0.5rem', padding: '1.5rem', width: '100%', maxWidth: '600px', maxHeight: '90vh', overflowY: 'auto', border: '1px solid #374151' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>⚙️ Настройки</h3>
              <button onClick={() => setActiveModal(null)} style={{ color: '#9ca3af', fontSize: '1.5rem', background: 'none', border: 'none' }}>×</button>
            </div>

            <p style={sectionTitleStyle}>📁 ПАПКИ</p>
            <div style={{ marginBottom: '1rem' }}>
              <p style={{ fontSize: '0.875rem', color: '#9ca3af', marginBottom: '0.5rem' }}>Папка чатов:</p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input value={dataFolder} readOnly style={{ flex: 1, backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563', fontSize: '0.8rem' }} />
                <button onClick={handleSelectFolder} style={{ backgroundColor: '#2563eb', color: 'white', border: 'none', padding: '0.5rem 1rem', borderRadius: '0.375rem', cursor: 'pointer', fontSize: '0.875rem' }}>Изменить</button>
              </div>
            </div>
            <div style={{ marginBottom: '1.5rem' }}>
              <p style={{ fontSize: '0.875rem', color: '#9ca3af', marginBottom: '0.5rem' }}>Папка моделей:</p>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input value={localModels.length > 0 ? localModels[0].path.split('\\').slice(0, -1).join('\\') : 'Не выбрана'} readOnly style={{ flex: 1, backgroundColor: '#374151', color: '#f3f4f6', padding: '0.5rem', borderRadius: '0.375rem', border: '1px solid #4b5563', fontSize: '0.8rem' }} />
                <button onClick={handleSelectModelsFolder} style={{ backgroundColor: '#2563eb', color: 'white', border: 'none', padding: '0.5rem 1rem', borderRadius: '0.375rem', cursor: 'pointer', fontSize: '0.875rem' }}>Изменить</button>
              </div>
            </div>

            <p style={sectionTitleStyle}>🤖 ПАРАМЕТРЫ МОДЕЛИ</p>
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <label style={{ fontSize: '0.875rem', color: '#e5e7eb' }}>Temperature (креативность)</label>
                <span style={{ fontSize: '0.875rem', color: '#60a5fa' }}>{settings.temperature.toFixed(2)}</span>
              </div>
              <input type="range" min="0" max="1" step="0.05" value={settings.temperature} onChange={(e) => saveSettings({ temperature: parseFloat(e.target.value) })} style={{ width: '100%' }} />
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <label style={{ fontSize: '0.875rem', color: '#e5e7eb' }}>Максимум токенов ответа</label>
                <span style={{ fontSize: '0.875rem', color: '#60a5fa' }}>{settings.maxTokens}</span>
              </div>
              <input type="range" min="100" max="4000" step="100" value={settings.maxTokens} onChange={(e) => saveSettings({ maxTokens: parseInt(e.target.value) })} style={{ width: '100%' }} />
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <label style={{ fontSize: '0.875rem', color: '#e5e7eb' }}>Размер контекста (токенов)</label>
                <span style={{ fontSize: '0.875rem', color: '#60a5fa' }}>{settings.contextSize}</span>
              </div>
              <input type="range" min="2048" max="32768" step="1024" value={settings.contextSize} onChange={(e) => saveSettings({ contextSize: parseInt(e.target.value) })} style={{ width: '100%' }} />
            </div>

            <p style={sectionTitleStyle}>🖥️ ПАРАМЕТРЫ СЕРВЕРА</p>
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <label style={{ fontSize: '0.875rem', color: '#e5e7eb' }}>GPU-слои</label>
                <span style={{ fontSize: '0.875rem', color: '#60a5fa' }}>{settings.gpuLayers === -1 ? 'Авто' : settings.gpuLayers}</span>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <button onClick={() => saveSettings({ gpuLayers: -1 })} style={{ flex: 1, backgroundColor: settings.gpuLayers === -1 ? '#2563eb' : '#374151', color: 'white', border: 'none', padding: '0.5rem', borderRadius: '0.375rem', cursor: 'pointer', fontSize: '0.875rem' }}>🤖 Авто</button>
                <button onClick={() => saveSettings({ gpuLayers: 45 })} style={{ flex: 1, backgroundColor: settings.gpuLayers !== -1 ? '#2563eb' : '#374151', color: 'white', border: 'none', padding: '0.5rem', borderRadius: '0.375rem', cursor: 'pointer', fontSize: '0.875rem' }}>✋ Вручную</button>
              </div>
              {settings.gpuLayers !== -1 && (
                <>
                  <input type="range" min="0" max="99" step="1" value={settings.gpuLayers} onChange={(e) => saveSettings({ gpuLayers: parseInt(e.target.value) })} style={{ width: '100%' }} />
                  <p style={{ fontSize: '0.7rem', color: '#9ca3af', margin: '0.25rem 0 0 0' }}>0 = только CPU, 99 = вся модель на GPU</p>
                </>
              )}
              {settings.gpuLayers === -1 && (
                <p style={{ fontSize: '0.7rem', color: '#9ca3af', margin: '0.25rem 0 0 0' }}>Автоподбор: приложение само найдёт максимум слоёв</p>
              )}
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <label style={{ fontSize: '0.875rem', color: '#e5e7eb' }}>CPU-потоки</label>
                <span style={{ fontSize: '0.875rem', color: '#60a5fa' }}>{settings.cpuThreads}</span>
              </div>
              <input type="range" min="1" max="16" step="1" value={settings.cpuThreads} onChange={(e) => saveSettings({ cpuThreads: parseInt(e.target.value) })} style={{ width: '100%' }} />
            </div>

            <p style={sectionTitleStyle}>🎨 ИНТЕРФЕЙС</p>
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ fontSize: '0.875rem', color: '#e5e7eb', display: 'block', marginBottom: '0.5rem' }}>Размер шрифта в чате:</label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                {['small', 'medium', 'large'].map(size => (
                  <button key={size} onClick={() => saveSettings({ fontSize: size })} style={{ flex: 1, backgroundColor: settings.fontSize === size ? '#2563eb' : '#374151', color: 'white', border: 'none', padding: '0.5rem', borderRadius: '0.375rem', cursor: 'pointer', fontSize: '0.875rem' }}>
                    {size === 'small' ? 'Маленький' : size === 'medium' ? 'Средний' : 'Большой'}
                  </button>
                ))}
              </div>
            </div>

            <p style={sectionTitleStyle}>💬 ПОВЕДЕНИЕ</p>
            <div style={{ marginBottom: '1.5rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.875rem', color: '#e5e7eb' }}>
                <input type="checkbox" checked={settings.autoGenerateTitle} onChange={(e) => saveSettings({ autoGenerateTitle: e.target.checked })} />
                Автогенерация названия чата
              </label>
            </div>

            <p style={sectionTitleStyle}>ℹ️ О ПРОГРАММЕ</p>
            <div style={{ backgroundColor: '#374151', padding: '1rem', borderRadius: '0.375rem', marginBottom: '1rem' }}>
              <p style={{ margin: '0 0 0.5rem 0', fontSize: '1rem', fontWeight: '600' }}>CHAT-MAX</p>
              <p style={{ margin: '0 0 0.25rem 0', fontSize: '0.875rem', color: '#9ca3af' }}>Версия: {appVersion}</p>
              <p style={{ margin: 0, fontSize: '0.875rem', color: '#9ca3af' }}>Локальный AI-ассистент</p>
            </div>
            <button onClick={checkForUpdates} style={{ width: '100%', backgroundColor: '#374151', color: '#e5e7eb', padding: '0.5rem', borderRadius: '0.375rem', border: 'none', cursor: 'pointer', fontSize: '0.875rem' }}>
              🔄 Проверить обновления
            </button>

            <div style={{ marginTop: '1rem', padding: '0.75rem', backgroundColor: '#374151', borderRadius: '0.375rem', fontSize: '0.75rem', color: '#9ca3af' }}>
              <p style={{ margin: '0 0 0.25rem 0', fontWeight: '600' }}>⌨️ Горячие клавиши:</p>
              <p style={{ margin: 0 }}>Ctrl+N — новый чат • Ctrl+F — поиск • Esc — закрыть окно • Ctrl+Enter — отправить</p>
            </div>
          </div>
        </div>
      )}
            {/* МОДАЛКА: ОБНОВЛЕНИЕ ДОСТУПНО */}
      {updateInfo && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '1rem' }}>
          <div style={{ backgroundColor: '#1f2937', borderRadius: '0.5rem', padding: '1.5rem', width: '100%', maxWidth: '500px', maxHeight: '90vh', overflowY: 'auto', border: '1px solid #374151' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0 }}>🎉 Доступно обновление!</h3>
              <button onClick={() => setUpdateInfo(null)} style={{ color: '#9ca3af', fontSize: '1.5rem', background: 'none', border: 'none' }}>×</button>
            </div>

            <div style={{ marginBottom: '1rem' }}>
              <p style={{ fontSize: '0.875rem', color: '#9ca3af', marginBottom: '0.5rem' }}>Текущая версия:</p>
              <p style={{ fontSize: '1rem', color: '#f3f4f6', fontWeight: '600' }}>{updateInfo.currentVersion}</p>
            </div>

            <div style={{ marginBottom: '1rem' }}>
              <p style={{ fontSize: '0.875rem', color: '#9ca3af', marginBottom: '0.5rem' }}>Новая версия:</p>
              <p style={{ fontSize: '1.25rem', color: '#10b981', fontWeight: 'bold' }}>{updateInfo.latestVersion}</p>
            </div>

            {updateInfo.releaseNotes && (
              <div style={{ marginBottom: '1rem', padding: '0.75rem', backgroundColor: '#374151', borderRadius: '0.375rem' }}>
                <p style={{ fontSize: '0.75rem', color: '#9ca3af', marginBottom: '0.5rem' }}>Что нового:</p>
                <p style={{ fontSize: '0.875rem', color: '#e5e7eb', whiteSpace: 'pre-wrap' }}>{updateInfo.releaseNotes}</p>
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button 
                onClick={() => setUpdateInfo(null)} 
                style={{ 
                  flex: 1, backgroundColor: '#374151', color: '#e5e7eb', 
                  padding: '0.75rem', borderRadius: '0.375rem', border: 'none', 
                  cursor: 'pointer', fontSize: '0.875rem' 
                }}
              >
                Позже
              </button>
              <button 
                onClick={handleDownloadUpdate}
                disabled={downloadingUpdate}
                style={{ 
                  flex: 1, backgroundColor: downloadingUpdate ? '#4b5563' : '#059669', 
                  color: 'white', padding: '0.75rem', borderRadius: '0.375rem', 
                  border: 'none', cursor: downloadingUpdate ? 'not-allowed' : 'pointer',
                  fontSize: '0.875rem', fontWeight: '600'
                }}
              >
                {downloadingUpdate ? '⬇️ Скачивание...' : '⬇️ Скачать и установить'}
              </button>
            </div>
          </div>
        </div>
      )}
      
     {/* МОДАЛКА: ОБНОВЛЕНИЕ ДОСТУПНО */}
      {updateInfo && (
          <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100, padding: '1rem' }}>
              <div style={{ backgroundColor: '#1f2937', borderRadius: '0.5rem', padding: '1.5rem', width: '100%', maxWidth: '500px', border: '1px solid #374151' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                      <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', margin: 0, color: '#60a5fa' }}>🔄 Доступно обновление!</h3>
                      <button onClick={() => setUpdateInfo(null)} style={{ color: '#9ca3af', fontSize: '1.5rem', background: 'none', border: 'none' }}>×</button>
                  </div>
                  
                  <div style={{ marginBottom: '1rem' }}>
                      <p style={{ fontSize: '0.875rem', color: '#9ca3af', marginBottom: '0.5rem' }}>
                          Текущая версия: <span style={{ color: '#f3f4f6' }}>{updateInfo.currentVersion}</span>
                      </p>
                      <p style={{ fontSize: '0.875rem', color: '#9ca3af', marginBottom: '1rem' }}>
                          Новая версия: <span style={{ color: '#10b981', fontWeight: 'bold' }}>{updateInfo.latestVersion}</span>
                      </p>
                      
                      {updateInfo.releaseNotes && (
                          <div style={{ backgroundColor: '#374151', padding: '0.75rem', borderRadius: '0.375rem', marginBottom: '1rem', maxHeight: '200px', overflowY: 'auto' }}>
                              <p style={{ fontSize: '0.75rem', color: '#6b7280', marginBottom: '0.5rem' }}>Что нового:</p>
                              <pre style={{ fontSize: '0.8rem', color: '#e5e7eb', whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit' }}>
                                  {updateInfo.releaseNotes}
                              </pre>
                          </div>
                      )}
                  </div>
                  
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <button onClick={handleDownloadUpdate} style={{ 
                          flex: 1, backgroundColor: '#059669', color: 'white', padding: '0.75rem', 
                          borderRadius: '0.375rem', border: 'none', fontWeight: '500', cursor: 'pointer' 
                      }}>
                          📥 Скачать и установить
                      </button>
                      <button onClick={() => setUpdateInfo(null)} style={{ 
                          backgroundColor: '#374151', color: '#e5e7eb', padding: '0.75rem', 
                          borderRadius: '0.375rem', border: '1px solid #4b5563', cursor: 'pointer' 
                      }}>
                          Позже
                      </button>
                  </div>
              </div>
          </div>
      )}
     
    </div>
  );
}