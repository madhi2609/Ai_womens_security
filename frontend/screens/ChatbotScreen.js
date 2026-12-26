import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import ModuleLayout, { moduleStyles as styles } from "../components/ModuleLayout";
import { useSettings } from "../context/SettingsContext";
import {
  createChatConversation,
  deleteAllChatConversations,
  deleteChatConversation,
  getChatConversation,
  getChatConversations,
  renameChatConversation,
  sendChatMessage,
} from "../services/chat";
import { createClientMessageId, groupConversationsByDate } from "../services/chatHistory.cjs";

const COPY = {
  en: {
    welcome: "I’m SafeSteps’ AI assistant. Ask about any topic, including safety. I can share guidance, but I cannot contact anyone or activate emergency features for you.",
    noChats: "No conversations yet. Start a new chat whenever you’re ready.",
    question: "Ask me anything…",
    send: "Send",
    new: "New chat",
    refresh: "Refresh",
    loadMore: "Load older chats",
    rename: "Rename",
    save: "Save",
    retry: "Retry",
    history: "Your conversations",
    help: "Emergency help",
    sos: "Open SOS",
    contacts: "Emergency contacts",
    privacy: "Your messages are saved to your account and sent to the configured AI provider to generate replies. Do not include passwords, contact numbers, or other sensitive details. The assistant cannot send alerts or contact emergency services.",
    quick: ["I feel unsafe. What should I do?", "Help me plan a safer journey.", "How do I activate SOS?", "How can I report harassment?", "How do I manage emergency contacts?", "How does the Evidence Portal work?"],
    loading: "Thinking…",
    failed: "Could not get an AI response. Your message is still in the box; check your connection or try again.",
    loadFailed: "Could not load chat history. Check your connection and try again.",
    delete: "Delete conversation",
    confirmDelete: "Delete this conversation and its messages? This cannot be undone.",
    cancel: "Cancel",
    deleteAction: "Delete",
    deleteAll: "Delete all history",
    confirmDeleteAll: "Delete all your conversations and messages? This cannot be undone.",
    voice: "Speak a message",
    stopVoice: "Stop listening",
    speechUnavailable: "Speech recognition is unavailable on this device or for the selected language.",
    permissionDenied: "Microphone or speech recognition permission was denied.",
    voiceError: "Speech recognition failed. You can type your message instead.",
    read: "Read response aloud",
    stopSpeaking: "Stop speaking",
    speakUnavailable: "Text-to-speech is unavailable for this language on this device.",
    language: "Chat language",
    spoken: "Spoken responses",
    yes: "On",
    no: "Off",
    empty: "Type a message or choose a suggestion to start.",
    emergencyGuidance: "If you are in immediate danger, move toward a staffed or public place if you can, contact someone you trust, and call your local emergency number.",
  },
  kn: {
    welcome: "ನಾನು SafeSteps AI ಸುರಕ್ಷತಾ ಸಹಾಯಕ. ಪ್ರಾಯೋಗಿಕ ಸಲಹೆ ನೀಡುತ್ತೇನೆ; ಆದರೆ ಯಾರನ್ನೂ ಸಂಪರ್ಕಿಸಲು ಅಥವಾ ತುರ್ತು ವೈಶಿಷ್ಟ್ಯಗಳನ್ನು ಸಕ್ರಿಯಗೊಳಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.", emergencyGuidance: "ತಕ್ಷಣದ ಅಪಾಯವಿದ್ದರೆ, ಸಾಧ್ಯವಾದರೆ ಸಿಬ್ಬಂದಿ ಇರುವ ಅಥವಾ ಸಾರ್ವಜನಿಕ ಸ್ಥಳಕ್ಕೆ ಹೋಗಿ, ವಿಶ್ವಾಸದ ವ್ಯಕ್ತಿಯನ್ನು ಸಂಪರ್ಕಿಸಿ ಮತ್ತು ಸ್ಥಳೀಯ ತುರ್ತು ಸಂಖ್ಯೆಗೆ ಕರೆ ಮಾಡಿ.",
    noChats: "ಇನ್ನೂ ಸಂಭಾಷಣೆಗಳಿಲ್ಲ. ಹೊಸ ಸಂಭಾಷಣೆಯನ್ನು ಪ್ರಾರಂಭಿಸಿ.", question: "ಸುರಕ್ಷತೆ ಬಗ್ಗೆ ಕೇಳಿ…", send: "ಕಳುಹಿಸಿ", new: "ಹೊಸ ಚಾಟ್", history: "ನಿಮ್ಮ ಸಂಭಾಷಣೆಗಳು", help: "ತುರ್ತು ಸಹಾಯ", sos: "SOS ತೆರೆಯಿರಿ", contacts: "ತುರ್ತು ಸಂಪರ್ಕಗಳು", privacy: "ನಿಮ್ಮ ಸಂದೇಶಗಳು ಖಾತೆಯಲ್ಲಿ ಉಳಿಯುತ್ತವೆ ಮತ್ತು ಉತ್ತರಗಳಿಗಾಗಿ ಆಯ್ಕೆ ಮಾಡಿದ AI ಸೇವೆಗೆ ಕಳುಹಿಸಲಾಗುತ್ತವೆ. ಪಾಸ್‌ವರ್ಡ್ ಅಥವಾ ಖಾಸಗಿ ವಿವರಗಳನ್ನು ಸೇರಿಸಬೇಡಿ. ಸಹಾಯಕ ಎಚ್ಚರಿಕೆ ಕಳುಹಿಸಲು ಅಥವಾ ತುರ್ತು ಸೇವೆಗಳನ್ನು ಸಂಪರ್ಕಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.", quick: ["ನಾನು ಅಸುರಕ್ಷಿತವಾಗಿ ಭಾಸವಾಗುತ್ತಿದೆ. ಏನು ಮಾಡಲಿ?", "ಸುರಕ್ಷಿತ ಪ್ರಯಾಣ ಯೋಜಿಸಲು ಸಹಾಯ ಮಾಡಿ.", "SOS ಅನ್ನು ಹೇಗೆ ಸಕ್ರಿಯಗೊಳಿಸಲಿ?", "ಕಿರುಕುಳವನ್ನು ಹೇಗೆ ವರದಿ ಮಾಡಲಿ?", "ತುರ್ತು ಸಂಪರ್ಕಗಳನ್ನು ಹೇಗೆ ನಿರ್ವಹಿಸಲಿ?", "ಸಾಕ್ಷ್ಯ ಪೋರ್ಟಲ್ ಹೇಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ?"], loading: "ಉತ್ತರ ಸಿದ್ಧವಾಗುತ್ತಿದೆ…", failed: "AI ಉತ್ತರ ಸಿಗಲಿಲ್ಲ. ನಿಮ್ಮ ಸಂದೇಶ ಉಳಿದಿದೆ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.", loadFailed: "ಚಾಟ್ ಇತಿಹಾಸವನ್ನು ತೆರೆಯಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ.", delete: "ಸಂಭಾಷಣೆ ಅಳಿಸಿ", confirmDelete: "ಈ ಸಂಭಾಷಣೆ ಮತ್ತು ಸಂದೇಶಗಳನ್ನು ಅಳಿಸಬೇಕೇ? ಇದನ್ನು ಹಿಂದಿರುಗಿಸಲಾಗುವುದಿಲ್ಲ.", cancel: "ರದ್ದು", deleteAction: "ಅಳಿಸಿ", voice: "ಸಂದೇಶವನ್ನು ಮಾತನಾಡಿ", stopVoice: "ಕೇಳುವುದನ್ನು ನಿಲ್ಲಿಸಿ", speechUnavailable: "ಈ ಸಾಧನ ಅಥವಾ ಭಾಷೆಯಲ್ಲಿ ಧ್ವನಿ ಗುರುತಿಸುವಿಕೆ ಲಭ್ಯವಿಲ್ಲ.", permissionDenied: "ಮೈಕ್ರೋಫೋನ್ ಅಥವಾ ಮಾತಿನ ಅನುಮತಿ ನಿರಾಕರಿಸಲಾಗಿದೆ.", voiceError: "ಧ್ವನಿ ಗುರುತಿಸುವಿಕೆ ವಿಫಲವಾಗಿದೆ. ಸಂದೇಶವನ್ನು ಟೈಪ್ ಮಾಡಬಹುದು.", read: "ಉತ್ತರವನ್ನು ಓದಿ", stopSpeaking: "ಓದುವುದನ್ನು ನಿಲ್ಲಿಸಿ", speakUnavailable: "ಈ ಸಾಧನದಲ್ಲಿ ಈ ಭಾಷೆಗೆ ಧ್ವನಿ ಲಭ್ಯವಿಲ್ಲ.", language: "ಚಾಟ್ ಭಾಷೆ", spoken: "ಧ್ವನಿ ಉತ್ತರಗಳು", yes: "ಹೌದು", no: "ಇಲ್ಲ", empty: "ಪ್ರಾರಂಭಿಸಲು ಸಂದೇಶ ಬರೆಯಿರಿ ಅಥವಾ ಸಲಹೆ ಆರಿಸಿ."
  },
};
COPY.hi = {
  ...COPY.en,
  welcome: "मैं SafeSteps का AI सहायक हूँ। सुरक्षा सहित किसी भी विषय पर पूछें। मैं मार्गदर्शन दे सकता हूँ, लेकिन किसी से संपर्क नहीं कर सकता या आपातकालीन सुविधा सक्रिय नहीं कर सकता।",
  noChats: "अभी कोई बातचीत नहीं है। नई चैट शुरू करें।",
  question: "मुझसे कुछ भी पूछें…",
  send: "भेजें",
  new: "नई चैट",
  refresh: "रीफ़्रेश करें",
  loadMore: "पुरानी चैट लोड करें",
  rename: "नाम बदलें",
  save: "सहेजें",
  retry: "फिर कोशिश करें",
  history: "आपकी बातचीत",
  help: "आपातकालीन सहायता",
  sos: "SOS खोलें",
  contacts: "आपातकालीन संपर्क",
  privacy: "आपके संदेश आपके खाते में सहेजे जाते हैं और जवाब बनाने के लिए चुने गए AI प्रदाता को भेजे जाते हैं। पासवर्ड या अन्य संवेदनशील जानकारी न भेजें। सहायक अलर्ट नहीं भेज सकता और आपातकालीन सेवाओं से संपर्क नहीं कर सकता।",
  quick: ["मुझे असुरक्षित महसूस हो रहा है। मुझे क्या करना चाहिए?", "सुरक्षित यात्रा की योजना बनाने में मदद करें।", "मैं SOS कैसे सक्रिय करूँ?", "मैं उत्पीड़न की रिपोर्ट कैसे करूँ?", "मैं आपातकालीन संपर्क कैसे प्रबंधित करूँ?", "Evidence Portal कैसे काम करता है?"],
  loading: "जवाब तैयार हो रहा है…",
  failed: "AI से जवाब नहीं मिला। आपका संदेश बॉक्स में है; कनेक्शन जाँचें या फिर कोशिश करें।",
  loadFailed: "चैट इतिहास लोड नहीं हुआ। कनेक्शन जाँचें और फिर कोशिश करें।",
  delete: "बातचीत हटाएँ",
  confirmDelete: "यह बातचीत और इसके संदेश हटाएँ? इसे वापस नहीं लाया जा सकता।",
  cancel: "रद्द करें",
  deleteAction: "हटाएँ",
  deleteAll: "पूरा इतिहास हटाएँ",
  confirmDeleteAll: "आपकी सभी बातचीत और संदेश हटाएँ? इसे वापस नहीं लाया जा सकता।",
  voice: "बोलकर संदेश दें",
  stopVoice: "सुनना बंद करें",
  speechUnavailable: "इस डिवाइस या चुनी गई भाषा में वाक् पहचान उपलब्ध नहीं है।",
  permissionDenied: "माइक्रोफ़ोन या वाक् पहचान की अनुमति नहीं मिली।",
  voiceError: "वाक् पहचान विफल हुई। आप संदेश टाइप कर सकते हैं।",
  read: "जवाब सुनें",
  stopSpeaking: "बोलना बंद करें",
  speakUnavailable: "इस डिवाइस पर इस भाषा के लिए पाठ से आवाज़ उपलब्ध नहीं है।",
  language: "चैट की भाषा",
  spoken: "जवाब बोलकर सुनाएँ",
  yes: "चालू",
  no: "बंद",
  empty: "शुरू करने के लिए संदेश लिखें या कोई सुझाव चुनें।",
  emergencyGuidance: "अगर आप तत्काल खतरे में हैं, तो संभव हो तो किसी सार्वजनिक या कर्मचारियों वाली जगह जाएँ, भरोसेमंद व्यक्ति से संपर्क करें और स्थानीय आपातकालीन नंबर पर कॉल करें।",
};
const LANGS = [{ id: "en", label: "English", voice: "en-IN" }, { id: "hi", label: "हिन्दी", voice: "hi-IN" }, { id: "kn", label: "ಕನ್ನಡ", voice: "kn-IN" }];
const VOICE_MESSAGES = {
  moduleUnavailable: "Voice input requires the SafeSteps Android app build with speech recognition enabled.",
  serviceUnavailable: "No speech recognition service is enabled. Install or enable Google Speech Services or another speech service in Android settings.",
  permissionDenied: "Microphone access is off. Allow it in Android Settings > Apps > SafeSteps > Permissions, then try again.",
  network: "The speech service could not connect. Check your connection and try again.",
  noSpeech: "No speech was detected. Tap the microphone and try again.",
  failure: "Speech recognition failed. You can type your message instead.",
};

function speechErrorMessage(code, language) {
  const languageName = { en: "English", hi: "Hindi", kn: "Kannada" }[language] || "selected language";
  if (code === "language-not-supported") {
    return `The installed speech service does not support ${languageName}. Install its language pack or choose another chat language.`;
  }
  if (code === "service-not-allowed") return VOICE_MESSAGES.serviceUnavailable;
  if (code === "not-allowed") return VOICE_MESSAGES.permissionDenied;
  if (code === "network") return VOICE_MESSAGES.network;
  if (code === "no-speech" || code === "speech-timeout") return VOICE_MESSAGES.noSpeech;
  return VOICE_MESSAGES.failure;
}

function loadSpeechRecognitionModule() {
  try {
    return require("expo-speech-recognition").ExpoSpeechRecognitionModule || null;
  } catch {
    // Older development builds do not contain the native module. Text chat remains usable.
    return null;
  }
}

function loadSpeechModule() {
  try {
    return require("expo-speech");
  } catch {
    // Keep text chat available if the installed native build predates TTS.
    return null;
  }
}

export default function ChatbotScreen({ navigation }) {
  const { preferences, updatePreferences } = useSettings();
  const language = ["en", "hi", "kn"].includes(preferences.chatLanguage) ? preferences.chatLanguage : "en";
  const t = COPY[language];
  const [conversations, setConversations] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyOffset, setHistoryOffset] = useState(0);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [conversationId, setConversationId] = useState(null);
  const [historyVisible, setHistoryVisible] = useState(false);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [error, setError] = useState("");
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceAvailable, setVoiceAvailable] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const scroll = useRef(null);
  const speechModule = useRef(null);
  const speechSynthesis = useRef(null);
  const mounted = useRef(true);

  const refreshHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const page = await getChatConversations(20, 0);
      if (!mounted.current) return;
      setConversations(page.items || []);
      setHistoryTotal(page.total || 0);
      setHistoryOffset((page.items || []).length);
      setError("");
    } catch (e) {
      if (mounted.current) setError(e.message || t.loadFailed);
    } finally {
      if (mounted.current) setHistoryLoading(false);
    }
  }, [t.loadFailed]);

  const loadMoreHistory = async () => {
    if (historyLoading || conversations.length >= historyTotal) return;
    setHistoryLoading(true);
    try {
      const page = await getChatConversations(20, historyOffset);
      setConversations((current) => [...current, ...(page.items || [])]);
      setHistoryOffset(historyOffset + (page.items || []).length);
      setHistoryTotal(page.total || historyTotal);
    } catch (e) { setError(e.message || t.loadFailed); }
    finally { setHistoryLoading(false); }
  };

  useEffect(() => {
    mounted.current = true;
    refreshHistory();
    const nativeSpeech = loadSpeechRecognitionModule();
    speechModule.current = nativeSpeech;
    speechSynthesis.current = loadSpeechModule();
    const listeners = [];
    if (nativeSpeech && typeof nativeSpeech.addListener === "function") {
      try {
        listeners.push(
          nativeSpeech.addListener("start", () => { setVoiceActive(true); setVoiceStatus(""); }),
          nativeSpeech.addListener("end", () => setVoiceActive(false)),
          nativeSpeech.addListener("result", (event) => {
            const recognized = event.results?.[0]?.transcript;
            if (recognized) setDraft(recognized);
          }),
          nativeSpeech.addListener("error", (event) => {
            setVoiceActive(false);
            const message = speechErrorMessage(event?.error, language);
            setError(message);
            if (event?.error === "service-not-allowed") {
              setVoiceAvailable(false);
              setVoiceStatus(VOICE_MESSAGES.serviceUnavailable);
            }
          })
        );
        let available = typeof nativeSpeech.isRecognitionAvailable === "function" && nativeSpeech.isRecognitionAvailable();
        if (Platform.OS === "android") {
          const services = nativeSpeech.getSpeechRecognitionServices?.() || [];
          const defaultService = nativeSpeech.getDefaultRecognitionService?.()?.packageName || "";
          available = available && (services.length > 0 || Boolean(defaultService));
        }
        setVoiceAvailable(available);
        setVoiceStatus(available ? "" : VOICE_MESSAGES.serviceUnavailable);
      } catch (e) {
        console.warn("[Chat voice] stage=module_unavailable error_type=" + (e?.name || "Error"));
        speechModule.current = null;
        setVoiceAvailable(false);
        setVoiceStatus(VOICE_MESSAGES.serviceUnavailable);
      }
    } else {
      setVoiceAvailable(false);
      setVoiceStatus(VOICE_MESSAGES.moduleUnavailable);
    }
    return () => {
      mounted.current = false;
      listeners.forEach((listener) => listener?.remove?.());
      try { nativeSpeech?.abort?.(); } catch { /* Native module may be absent in an older build. */ }
      speechModule.current = null;
      try {
        const stopped = speechSynthesis.current?.stop?.();
        stopped?.catch?.(() => {});
      } catch { /* TTS is optional when running an older native build. */ }
      speechSynthesis.current = null;
    };
  }, [refreshHistory, language, t.voiceError]);

  const openConversation = async (id) => {
    setError("");
    setLoading(true);
    try {
      const conversation = await getChatConversation(id);
      setConversationId(id);
      setHistoryVisible(false);
      setMessages(conversation.messages || []);
      const savedLanguage = conversation.messages?.length ? conversation.language : language;
      const nextLanguage = ["en", "hi", "kn"].includes(savedLanguage) ? savedLanguage : "en";
      updatePreferences({ chatLanguage: nextLanguage });
    } catch (e) {
      setError(e.message || t.loadFailed);
    } finally {
      setLoading(false);
    }
  };

  const startConversation = async () => {
    try {
      const created = await createChatConversation();
      setConversations((current) => [created, ...current]);
      setHistoryTotal((current) => current + 1);
      setConversationId(created.id);
      setHistoryVisible(false);
      setMessages([]);
      setError("");
    } catch (e) {
      setError(e.message || t.loadFailed);
    }
  };

  const send = async (suggestion) => {
    const text = (suggestion ?? draft).trim();
    if (!text || loading) return;
    setDraft(text);
    setError("");
    setLoading(true);
    const requestId = createClientMessageId();
    let targetId = conversationId;
    try {
      if (!targetId) {
        const created = await createChatConversation();
        targetId = created.id;
        setConversationId(targetId);
        setConversations((current) => [created, ...current]);
        setHistoryTotal((current) => current + 1);
      }
      const result = await sendChatMessage(targetId, text, language, requestId);
      if (!Array.isArray(result) || result.length !== 2 || !result[1]?.content) {
        throw new Error("The backend returned an invalid chat response. Please retry.");
      }
      setMessages((current) => [...current.filter((message) => message.client_message_id !== requestId), ...result]);
      setConversations((current) => current.map((item) => item.id === targetId ? { ...item, title: item.title === "New conversation" ? text.slice(0, 120) : item.title, updated_at: new Date().toISOString() } : item).sort((a, b) => b.updated_at.localeCompare(a.updated_at)));
      setDraft("");
    } catch (e) {
      console.warn("[Chat] stage=send_failed exception_type=" + (e?.name || "Error"));
      if (targetId) setMessages((current) => [...current.filter((message) => message.client_message_id !== requestId), { id: requestId, client_message_id: requestId, role: "user", content: text, status: "failed", created_at: new Date().toISOString() }]);
      setDraft("");
      setError(e.message || t.failed);
    } finally {
      setLoading(false);
    }
  };

  const retryMessage = async (message) => {
    if (!conversationId || loading) return;
    setLoading(true); setError("");
    try {
      const result = await sendChatMessage(conversationId, message.content, language, message.client_message_id);
      setMessages((current) => [...current.filter((item) => item.client_message_id !== message.client_message_id), ...result]);
      setError("");
    } catch (e) { setError(e.message || t.failed); }
    finally { setLoading(false); }
  };

  const saveRename = async () => {
    if (!renameTarget || !renameDraft.trim()) return;
    try {
      const updated = await renameChatConversation(renameTarget.id, renameDraft.trim());
      setConversations((current) => current.map((item) => item.id === updated.id ? updated : item));
      setRenameTarget(null); setRenameDraft("");
    } catch (e) { setError(e.message || t.loadFailed); }
  };

  const askDelete = (id) => Alert.alert(t.delete, t.confirmDelete, [
    { text: t.cancel, style: "cancel" },
    { text: t.deleteAction, style: "destructive", onPress: async () => {
      try {
        await deleteChatConversation(id);
        setConversations((current) => current.filter((item) => item.id !== id));
        setHistoryTotal((current) => Math.max(0, current - 1));
        if (conversationId === id) { setConversationId(null); setMessages([]); }
      } catch (e) { setError(e.message || t.loadFailed); }
    } },
  ]);

  const askDeleteAll = () => Alert.alert(t.deleteAll || "Delete all history", t.confirmDeleteAll || "Delete all your conversations and messages?", [
    { text: t.cancel, style: "cancel" },
    { text: t.deleteAction, style: "destructive", onPress: async () => {
      try {
        await deleteAllChatConversations();
        setConversations([]);
        setHistoryTotal(0);
        setHistoryOffset(0);
        setConversationId(null);
        setMessages([]);
        setError("");
      } catch (e) { setError(e.message || t.loadFailed); }
    } },
  ]);

  const toggleVoice = async () => {
    const nativeSpeech = speechModule.current;
    if (!nativeSpeech) { setError(VOICE_MESSAGES.moduleUnavailable); return; }
    if (voiceActive) {
      try { await nativeSpeech.stop(); } catch { setError(t.voiceError); }
      return;
    }
    try {
      if (!nativeSpeech.isRecognitionAvailable?.()) {
        setVoiceAvailable(false);
        setVoiceStatus(VOICE_MESSAGES.serviceUnavailable);
        setError(VOICE_MESSAGES.serviceUnavailable);
        return;
      }
      if (Platform.OS === "android") {
        const services = nativeSpeech.getSpeechRecognitionServices?.() || [];
        const defaultService = nativeSpeech.getDefaultRecognitionService?.()?.packageName || "";
        if (!services.length && !defaultService) {
          setVoiceAvailable(false);
          setVoiceStatus(VOICE_MESSAGES.serviceUnavailable);
          setError(VOICE_MESSAGES.serviceUnavailable);
          return;
        }
      }
      const requestPermission = Platform.OS === "android"
        ? nativeSpeech.requestMicrophonePermissionsAsync || nativeSpeech.requestPermissionsAsync
        : nativeSpeech.requestPermissionsAsync;
      const permission = await requestPermission.call(nativeSpeech);
      if (!permission.granted) {
        setVoiceStatus(VOICE_MESSAGES.permissionDenied);
        setError(VOICE_MESSAGES.permissionDenied);
        return;
      }
      const preferredLocale = LANGS.find((item) => item.id === language).voice;
      let locale = preferredLocale;
      if (Platform.OS === "android" && Number(Platform.Version) >= 33) {
        try {
          const supported = await nativeSpeech.getSupportedLocales?.({});
          if (supported?.locales?.length) {
            const languageLocales = supported.locales.filter((value) => value.toLowerCase().split(/[-_]/)[0] === language);
            if (!languageLocales.length) {
              const message = speechErrorMessage("language-not-supported", language);
              setError(message);
              return;
            }
            locale = languageLocales.find((value) => value.toLowerCase() === preferredLocale.toLowerCase()) || languageLocales[0];
          }
        } catch (localeError) {
          console.warn("[Chat voice] stage=locale_check_unavailable error_type=" + (localeError?.name || "Error"));
        }
      }
      setError("");
      setVoiceStatus("");
      setVoiceAvailable(true);
      nativeSpeech.start({ lang: locale, interimResults: true, continuous: false, maxAlternatives: 1 });
    } catch (e) {
      console.warn("[Chat voice] stage=start_failed error_type=" + (e?.name || "Error"));
      const message = speechErrorMessage(e?.code || e?.message, language);
      setVoiceStatus(message);
      setError(message);
    }
  };

  const readAloud = async (text) => {
    const tts = speechSynthesis.current;
    if (!tts) { setError(t.speakUnavailable); return; }
    try {
      if (speaking) { await tts.stop(); setSpeaking(false); return; }
      const voices = await tts.getAvailableVoicesAsync();
      const locale = LANGS.find((item) => item.id === language).voice;
      if (!voices.some((voice) => voice.language?.toLowerCase().startsWith(language))) {
        setError(t.speakUnavailable); return;
      }
      setError("");
      setSpeaking(true);
      tts.speak(text, { language: locale, onDone: () => setSpeaking(false), onStopped: () => setSpeaking(false), onError: () => { setSpeaking(false); setError(t.speakUnavailable); } });
    } catch { setSpeaking(false); setError(t.speakUnavailable); }
  };

  return (
    <ModuleLayout
      navigation={navigation}
      title="AI Safety Chatbot"
      subtitle="Private, account-based safety guidance"
      keyboardAvoiding
      scrollable={false}
      headerWrap
      headerRight={(
        <Pressable accessibilityRole="button" accessibilityLabel={t.history} onPress={() => setHistoryVisible(true)} style={chatStyles.headerHistory}>
          <Text style={chatStyles.headerHistoryIcon}>☰</Text>
        </Pressable>
      )}
      contentStyle={chatStyles.fullScreenContent}
    >
      <View style={chatStyles.screen}>
        <View style={chatStyles.toolbar}>
          <View style={chatStyles.languageRow}>
            {LANGS.map((item) => (
              <Pressable key={item.id} accessibilityRole="button" accessibilityState={{ selected: language === item.id }} onPress={() => updatePreferences({ chatLanguage: item.id })} style={[chatStyles.languageChip, language === item.id && chatStyles.languageChipSelected]}>
                <Text style={[chatStyles.languageText, language === item.id && chatStyles.languageTextSelected]}>{item.label}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable accessibilityRole="switch" accessibilityState={{ checked: !!preferences.chatSpokenResponses }} onPress={() => updatePreferences({ chatSpokenResponses: !preferences.chatSpokenResponses })} style={chatStyles.spokenToggle}>
            <Text style={chatStyles.spokenLabel}>{t.spoken}</Text>
            <Text style={chatStyles.spokenValue}>{preferences.chatSpokenResponses ? t.yes : t.no}</Text>
          </Pressable>
        </View>
        {voiceStatus ? <Text accessibilityRole="alert" style={chatStyles.voiceStatus}>{voiceStatus}</Text> : null}
        {error ? <Text accessibilityRole="alert" style={chatStyles.error}>{error}</Text> : null}
        <ScrollView
          ref={scroll}
          style={chatStyles.transcript}
          contentContainerStyle={chatStyles.messages}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
          onLayout={() => scroll.current?.scrollToEnd({ animated: false })}
        >
          <View style={[chatStyles.messageWrap, chatStyles.assistantWrap]}>
            <View style={[chatStyles.bubble, chatStyles.assistant]}>
              <Text style={chatStyles.welcomeText}>{t.welcome}</Text>
            </View>
          </View>
          {messages.length ? messages.map((message) => (
            <View key={message.id || message.client_message_id} style={[chatStyles.messageWrap, message.role === "user" ? chatStyles.userWrap : chatStyles.assistantWrap]}>
              <View style={[chatStyles.bubble, message.role === "user" ? chatStyles.user : chatStyles.assistant]}>
                {renderMarkdown(message.content, message.role === "user", chatStyles)}
              </View>
              {message.role === "user" && message.status === "failed" ? <Pressable accessibilityRole="button" onPress={() => retryMessage(message)}><Text style={chatStyles.retry}>{t.retry}</Text></Pressable> : null}
              {message.role === "assistant" && preferences.chatSpokenResponses ? <Pressable accessibilityRole="button" onPress={() => readAloud(message.content)}><Text style={chatStyles.retry}>{speaking ? t.stopSpeaking : t.read}</Text></Pressable> : null}
            </View>
          )) : <View style={chatStyles.suggestions}><Text style={chatStyles.empty}>{t.empty}</Text>{t.quick.map((item) => <Pressable key={item} accessibilityRole="button" onPress={() => send(item)} style={chatStyles.quick}><Text style={chatStyles.quickText}>{item}</Text></Pressable>)}</View>}
          {loading ? <View style={[chatStyles.bubble, chatStyles.assistant, chatStyles.loading]}><ActivityIndicator color="#EC167B" /><Text style={chatStyles.loadingText}>{t.loading}</Text></View> : null}
        </ScrollView>
        <View style={chatStyles.composer}>
          <TextInput accessibilityLabel={t.question} editable={!loading} maxLength={1000} multiline onChangeText={setDraft} onSubmitEditing={() => send()} placeholder={t.question} placeholderTextColor="#8790A5" returnKeyType="send" style={chatStyles.input} value={draft} />
          <Pressable accessibilityRole="button" accessibilityLabel={voiceActive ? t.stopVoice : t.voice} accessibilityState={{ disabled: loading || !voiceAvailable }} disabled={loading || !voiceAvailable} onPress={toggleVoice} style={[chatStyles.mic, (loading || !voiceAvailable) && chatStyles.controlDisabled]}>
            <Text style={chatStyles.micText}>{voiceActive ? "■" : "🎙"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={loading || !draft.trim()} onPress={() => send()} style={[chatStyles.sendButton, (loading || !draft.trim()) && chatStyles.controlDisabled]}>
            {loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={chatStyles.sendText}>{t.send}</Text>}
          </Pressable>
        </View>
      </View>

      <Modal visible={!!renameTarget} transparent animationType="fade" onRequestClose={() => setRenameTarget(null)}><View style={chatStyles.modalBackdrop}><View style={chatStyles.modalCard}><Text style={styles.heading}>{t.rename}</Text><TextInput value={renameDraft} onChangeText={setRenameDraft} maxLength={120} style={chatStyles.input} /><View style={chatStyles.row}><Pressable onPress={() => setRenameTarget(null)}><Text style={chatStyles.link}>{t.cancel}</Text></Pressable><Pressable onPress={saveRename} style={chatStyles.smallButton}><Text style={chatStyles.smallButtonText}>{t.save}</Text></Pressable></View></View></View></Modal>

      <Modal visible={historyVisible} animationType="slide" transparent onRequestClose={() => setHistoryVisible(false)}>
        <View style={chatStyles.historyBackdrop}>
          <View style={chatStyles.historyPanel}>
            <View style={chatStyles.historyHeader}>
              <View><Text style={chatStyles.historyTitle}>{t.history}</Text><Text style={chatStyles.historySubtitle}>{historyTotal} conversations</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel={t.cancel} onPress={() => setHistoryVisible(false)} style={chatStyles.closeButton}><Text style={chatStyles.closeText}>×</Text></Pressable>
            </View>
            <View style={chatStyles.historyActions}>
              <Pressable accessibilityRole="button" onPress={startConversation} style={chatStyles.newChatButton}><Text style={chatStyles.newChatText}>＋ {t.new}</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={askDeleteAll} style={chatStyles.deleteAllButton}><Text style={chatStyles.deleteAllText}>{t.deleteAll}</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={refreshHistory} style={chatStyles.refreshButton}><Text style={chatStyles.refreshText}>{t.refresh}</Text></Pressable>
            </View>
            {error ? <Text accessibilityRole="alert" style={chatStyles.error}>{error}</Text> : null}
            <ScrollView style={chatStyles.historyList} contentContainerStyle={chatStyles.historyContent} keyboardShouldPersistTaps="handled">
              {historyLoading && !conversations.length ? <ActivityIndicator color="#EC167B" /> : conversations.length ? groupConversationsByDate(conversations).map((group) => (
                <View key={group.title} style={chatStyles.historyGroup}>
                  <Text style={chatStyles.groupTitle}>{group.title}</Text>
                  {group.items.map((item) => <View key={item.id} style={chatStyles.historyItem}>
                    <Pressable onPress={() => openConversation(item.id)} accessibilityRole="button" style={[chatStyles.historyButton, conversationId === item.id && chatStyles.historySelected]}>
                      <Text numberOfLines={1} style={chatStyles.historyConversationTitle}>{item.title}</Text>
                      <Text style={chatStyles.date}>{new Date(item.updated_at).toLocaleDateString()}</Text>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={t.rename} onPress={() => { setHistoryVisible(false); setRenameTarget(item); setRenameDraft(item.title); }} style={chatStyles.historyAction}><Text style={chatStyles.historyActionText}>{t.rename}</Text></Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={t.delete} onPress={() => askDelete(item.id)} style={chatStyles.historyAction}><Text style={chatStyles.deleteText}>×</Text></Pressable>
                  </View>)}
                </View>
              )) : <Text style={chatStyles.noChats}>{t.noChats}</Text>}
              {conversations.length < historyTotal ? <Pressable onPress={loadMoreHistory} accessibilityRole="button" style={chatStyles.loadMore}><Text style={chatStyles.refreshText}>{t.loadMore}</Text></Pressable> : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ModuleLayout>
  );
}

function renderMarkdown(source, isUser, styles) {
  const colorStyle = isUser ? styles.markdownUserText : styles.markdownAssistantText;
  const lines = String(source || "").split(/\r?\n/);
  const inline = (value, keyPrefix) => value.split(/(\*\*[^*]+\*\*|__[^_]+__)/g).map((part, index) => {
    const bold = (part.startsWith("**") && part.endsWith("**")) || (part.startsWith("__") && part.endsWith("__"));
    const content = bold ? part.slice(2, -2) : part;
    return <Text key={`${keyPrefix}-${index}`} style={[colorStyle, bold && styles.markdownBold]}>{content}</Text>;
  });
  return (
    <View style={styles.markdownContent}>
      {lines.map((line, index) => {
        if (!line.trim()) return <View key={`space-${index}`} style={styles.markdownSpacer} />;
        const heading = line.match(/^\s*(#{1,6})\s+(.+)$/);
        const ordered = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
        const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
        if (heading) return <Text key={`heading-${index}`} style={[colorStyle, styles.markdownHeading]}>{inline(heading[2], `h${index}`)}</Text>;
        if (ordered || bullet) {
          const marker = ordered ? `${ordered[1]}.` : "•";
          const content = ordered ? ordered[2] : bullet[1];
          return <View key={`list-${index}`} style={styles.markdownListRow}><Text style={[colorStyle, styles.markdownMarker]}>{marker}</Text><Text style={[colorStyle, styles.markdownParagraph]}>{inline(content, `l${index}`)}</Text></View>;
        }
        return <Text key={`paragraph-${index}`} style={[colorStyle, styles.markdownParagraph]}>{inline(line, `p${index}`)}</Text>;
      })}
    </View>
  );
}

const chatStyles = StyleSheet.create({
  fullScreenContent: { alignSelf: "stretch", backgroundColor: "#0D1329", flex: 1, gap: 0, maxWidth: "100%", padding: 0, paddingBottom: 0, width: "100%" },
  screen: { flex: 1, gap: 10, minHeight: 0, paddingBottom: 8, paddingHorizontal: 14, paddingTop: 10 },
  headerHistory: { alignItems: "center", backgroundColor: "#F1EAFE", borderRadius: 22, height: 44, justifyContent: "center", width: 44 },
  headerHistoryIcon: { color: "#5E25B5", fontSize: 23, fontWeight: "700" },
  toolbar: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "space-between" },
  languageRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  languageChip: { borderColor: "#38425F", borderRadius: 16, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 7 },
  languageChipSelected: { backgroundColor: "#5E25B5", borderColor: "#A989F5" },
  languageText: { color: "#E3E7F2", fontSize: 12, fontWeight: "700" },
  languageTextSelected: { color: "#FFFFFF" },
  spokenToggle: { alignItems: "center", flexDirection: "row", gap: 7, paddingVertical: 5 },
  spokenLabel: { color: "#AEB7CC", fontSize: 11 },
  spokenValue: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  voiceStatus: { color: "#F7C7DA", fontSize: 12, lineHeight: 18, paddingHorizontal: 4 },
  error: { backgroundColor: "#3A1D35", borderColor: "#8D315C", borderRadius: 12, borderWidth: 1, color: "#FFD8E7", fontSize: 13, lineHeight: 18, padding: 10 },
  transcript: { flex: 1, minHeight: 0 },
  messages: { flexGrow: 1, gap: 9, paddingHorizontal: 3, paddingVertical: 10 },
  messageWrap: { maxWidth: "92%" },
  userWrap: { alignSelf: "flex-end" },
  assistantWrap: { alignSelf: "flex-start" },
  bubble: { borderRadius: 18, maxWidth: "100%", paddingHorizontal: 15, paddingVertical: 10 },
  assistant: { backgroundColor: "#F7F8FC", borderBottomLeftRadius: 6 },
  user: { backgroundColor: "#E91679", borderBottomRightRadius: 6 },
  welcomeText: { color: "#26324B", fontSize: 15, lineHeight: 22 },
  markdownContent: { gap: 2 },
  markdownAssistantText: { color: "#26324B", fontSize: 15, lineHeight: 22 },
  markdownUserText: { color: "#FFFFFF", fontSize: 15, lineHeight: 22 },
  markdownParagraph: { flexShrink: 1 },
  markdownHeading: { fontSize: 17, fontWeight: "800", lineHeight: 24, marginTop: 5 },
  markdownBold: { fontWeight: "800" },
  markdownListRow: { alignItems: "flex-start", flexDirection: "row", gap: 7, paddingLeft: 2 },
  markdownMarker: { fontWeight: "800", minWidth: 21 },
  markdownSpacer: { height: 5 },
  suggestions: { gap: 9, paddingTop: 8 },
  empty: { color: "#AEB7CC", fontSize: 13, lineHeight: 19, paddingHorizontal: 3 },
  quick: { alignSelf: "flex-start", backgroundColor: "#1B2340", borderColor: "#45416B", borderRadius: 16, borderWidth: 1, maxWidth: "100%", paddingHorizontal: 12, paddingVertical: 9 },
  quickText: { color: "#E8E4FF", fontSize: 13, lineHeight: 18 },
  loading: { alignItems: "center", flexDirection: "row", gap: 10 },
  loadingText: { color: "#3B4560", fontSize: 13 },
  retry: { color: "#E7B3D1", fontSize: 12, fontWeight: "700", paddingHorizontal: 4, paddingVertical: 5 },
  composer: { alignItems: "flex-end", borderTopColor: "#232C48", borderTopWidth: StyleSheet.hairlineWidth, flexDirection: "row", flexShrink: 0, gap: 8, paddingBottom: 2, paddingTop: 9 },
  input: { backgroundColor: "#FFFFFF", borderColor: "#DCE1EC", borderRadius: 20, borderWidth: 1, color: "#16233B", flex: 1, fontSize: 15, lineHeight: 21, maxHeight: 120, minHeight: 50, paddingHorizontal: 15, paddingVertical: 12, textAlignVertical: "top" },
  mic: { alignItems: "center", backgroundColor: "#302452", borderRadius: 16, height: 48, justifyContent: "center", width: 48 },
  micText: { color: "#DCCBFF", fontSize: 19 },
  sendButton: { alignItems: "center", backgroundColor: "#E91679", borderRadius: 16, height: 48, justifyContent: "center", minWidth: 68, paddingHorizontal: 14 },
  sendText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
  controlDisabled: { opacity: 0.48 },
  modalBackdrop: { alignItems: "center", backgroundColor: "rgba(6,10,24,0.72)", flex: 1, justifyContent: "center", padding: 24 },
  modalCard: { backgroundColor: "#FFFFFF", borderRadius: 16, gap: 14, padding: 20, width: "100%" },
  link: { color: "#5E25B5", fontSize: 12, fontWeight: "700", paddingVertical: 4 },
  smallButton: { backgroundColor: "#EC167B", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  smallButtonText: { color: "white", fontSize: 12, fontWeight: "800" },
  historyBackdrop: { backgroundColor: "rgba(6,10,24,0.66)", flex: 1, justifyContent: "flex-end" },
  historyPanel: { backgroundColor: "#11182F", borderTopLeftRadius: 24, borderTopRightRadius: 24, height: "88%", paddingBottom: 22, paddingHorizontal: 18, paddingTop: 20 },
  historyHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", paddingBottom: 14 },
  historyTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "800" },
  historySubtitle: { color: "#AEB7CC", fontSize: 12, marginTop: 3 },
  closeButton: { alignItems: "center", backgroundColor: "#242D49", borderRadius: 19, height: 38, justifyContent: "center", width: 38 },
  closeText: { color: "#FFFFFF", fontSize: 24, lineHeight: 28 },
  historyActions: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8, paddingBottom: 14 },
  newChatButton: { backgroundColor: "#E91679", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  newChatText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  deleteAllButton: { borderColor: "#8D315C", borderRadius: 12, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 9 },
  deleteAllText: { color: "#FFB6D3", fontSize: 11, fontWeight: "700" },
  refreshButton: { paddingHorizontal: 5, paddingVertical: 8 },
  refreshText: { color: "#D4C4FF", fontSize: 12, fontWeight: "700" },
  historyList: { flex: 1, minHeight: 0 },
  historyContent: { gap: 8, paddingBottom: 12 },
  historyGroup: { gap: 5 },
  groupTitle: { color: "#9AA6C1", fontSize: 11, fontWeight: "800", marginTop: 8, textTransform: "uppercase" },
  historyItem: { alignItems: "center", flexDirection: "row", gap: 5 },
  historyButton: { backgroundColor: "#19213C", borderColor: "#303A59", borderRadius: 12, borderWidth: 1, flex: 1, padding: 11 },
  historySelected: { borderColor: "#A989F5" },
  historyConversationTitle: { color: "#F4F5FA", fontSize: 13, fontWeight: "700" },
  date: { color: "#9AA6C1", fontSize: 10, marginTop: 4 },
  historyAction: { paddingHorizontal: 5, paddingVertical: 8 },
  historyActionText: { color: "#D4C4FF", fontSize: 11, fontWeight: "700" },
  deleteText: { color: "#FF91B9", fontSize: 19 },
  noChats: { color: "#AEB7CC", fontSize: 14, lineHeight: 21, paddingVertical: 20 },
  loadMore: { alignItems: "center", paddingVertical: 14 },
});
