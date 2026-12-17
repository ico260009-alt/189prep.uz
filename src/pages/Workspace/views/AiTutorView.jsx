import React, { useState, useEffect } from 'react';
import { Send, Plus, MessageSquare, Trash2 } from 'lucide-react';
import ProGate from '../../../components/ui/ProGate';
import ReactMarkdown from 'react-markdown';
import { supabase } from '../../../lib/supabase';
import { isSubscriptionActive } from '../../../lib/entitlements';

export default function AiTutorView({ lang, user, stats, onNavigate }) {
  const isUz = lang === 'uz';
  const hasPremium = isSubscriptionActive(user);

  const STORAGE_KEY = `189prep_ai_chats_${user?.id}`;
  const initialGreeting = isUz ? "Salom! Men sizning shaxsiy AI ustozingizman. Qanday savolingiz bor?" : "Привет! Я ваш личный ИИ-наставник. Какой у вас вопрос?";

  const [sessions, setSessions] = useState(() => {
    if (!user) return [];
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.length > 0) return parsed;
      } catch (e) {
        console.error("Failed to parse chat sessions", e);
      }
    }
    return [{ id: Date.now().toString(), title: isUz ? "Yangi suhbat" : "Новая беседа", messages: [{ role: 'model', content: initialGreeting }] }];
  });

  const [activeSessionId, setActiveSessionId] = useState(sessions[0]?.id);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [aiContext, setAiContext] = useState(stats);

  useEffect(() => {
    async function loadMistakesForAI() {
      if (!user) return;
      const { data: allAttempts } = await supabase
        .from('attempts')
        .select('question_id, is_correct, created_at, questions(text, topic, mock_tests(title))')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50); // Get last 50 attempts

      if (allAttempts) {
        const statusMap = new Map();
        for (const att of allAttempts) {
          if (!statusMap.has(att.question_id)) {
            statusMap.set(att.question_id, att);
          }
        }
        
        const currentMistakes = [];
        statusMap.forEach((att) => {
          if (!att.is_correct) {
            currentMistakes.push({
              text: att.questions?.text,
              topic: att.questions?.topic,
              mock: att.questions?.mock_tests?.title
            });
          }
        });
        
        setAiContext(prev => ({
           ...prev,
           recent_mistakes_from_mocks: currentMistakes.slice(0, 5)
        }));
      }
    }
    loadMistakesForAI();
  }, [user, stats]);

  useEffect(() => {
    if (user && sessions.length > 0) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    }
  }, [sessions, user, STORAGE_KEY]);

  const createNewSession = () => {
    const newId = Date.now().toString();
    const newSession = { id: newId, title: isUz ? "Yangi suhbat" : "Новая беседа", messages: [{ role: 'model', content: initialGreeting }] };
    setSessions([newSession, ...sessions]);
    setActiveSessionId(newId);
  };

  const deleteSession = (e, id) => {
    e.stopPropagation();
    const updated = sessions.filter(s => s.id !== id);
    if (updated.length === 0) {
      const newId = Date.now().toString();
      const newSession = { id: newId, title: isUz ? "Yangi suhbat" : "Новая беседа", messages: [{ role: 'model', content: initialGreeting }] };
      setSessions([newSession]);
      setActiveSessionId(newId);
    } else {
      setSessions(updated);
      if (activeSessionId === id) setActiveSessionId(updated[0].id);
    }
  };

  const sendMessage = async () => {
    if (!input.trim() || isLoading) return;
    
    const activeSessionIndex = sessions.findIndex(s => s.id === activeSessionId);
    if (activeSessionIndex === -1) return;
    
    const currentSession = sessions[activeSessionIndex];
    const newMessages = [...currentSession.messages, { role: 'user', content: input }];
    
    let title = currentSession.title;
    if (currentSession.messages.length <= 2 && title === (isUz ? "Yangi suhbat" : "Новая беседа")) {
       title = input.length > 25 ? input.substring(0, 25) + '...' : input;
    }
    
    const updatedSession = { ...currentSession, title, messages: newMessages };
    setSessions(prev => {
      const newArr = [...prev];
      newArr[activeSessionIndex] = updatedSession;
      return newArr;
    });
    
    setInput('');
    setIsLoading(true);

    try {
      const apiUrl = import.meta.env.VITE_API_URL || (window.location.hostname === 'localhost' ? 'http://localhost:3001' : '');
      const response = await fetch(`${apiUrl}/api/ai-tutor`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + ((await supabase.auth.getSession()).data.session?.access_token || '')
        },
        body: JSON.stringify({
          history: currentSession.messages,
          message: input,
          lang,
          userContext: aiContext
        })
      });

      if (!response.ok) throw new Error('Network response was not ok');
      const data = await response.json();
      
      setSessions(prev => {
        const newArr = [...prev];
        const idx = newArr.findIndex(s => s.id === activeSessionId);
        if (idx !== -1) {
          const finalMessages = [...newArr[idx].messages, { role: 'model', content: data.reply }];
          newArr[idx] = { ...newArr[idx], messages: finalMessages };
        }
        return newArr;
      });
    } catch (error) {
      console.error('Error sending message:', error);
      setSessions(prev => {
        const newArr = [...prev];
        const idx = newArr.findIndex(s => s.id === activeSessionId);
        if (idx !== -1) {
          const finalMessages = [...newArr[idx].messages, { role: 'model', content: isUz ? "Kechirasiz, xatolik yuz berdi. Iltimos qaytadan urinib ko'ring." : "Извините, произошла ошибка. Пожалуйста, попробуйте еще раз." }];
          newArr[idx] = { ...newArr[idx], messages: finalMessages };
        }
        return newArr;
      });
    } finally {
      setIsLoading(false);
    }
  };

  const ru = !isUz;
  if (!hasPremium) {
    return (
      <ProGate
        lang={lang}
        onNavigate={onNavigate}
        heading={ru ? 'ИИ-наставник' : 'AI ustoz'}
        title={ru ? 'ИИ-наставник входит в Pro' : 'AI ustoz Pro obunada'}
        body={ru ? 'Задавайте вопросы по любой теме теста. Наставник учитывает ваши последние ошибки.' : 'Testdagi istalgan mavzu bo‘yicha savol bering. Ustoz oxirgi xatolaringizni hisobga oladi.'}
      />
    );
  }

  const activeSession = sessions.find(s => s.id === activeSessionId) || sessions[0];

  return (
    <div className="page fade-in tutor">
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'ИИ-наставник' : 'AI ustoz'}</h1>
          <p>{ru ? 'Ответы ИИ могут содержать ошибки: сверяйте с учебником.' : 'AI javoblarida xato bo‘lishi mumkin: darslik bilan solishtiring.'}</p>
        </div>
        <button type="button" className="btn" onClick={createNewSession}><Plus size={16} aria-hidden="true" /> {ru ? 'Новый чат' : 'Yangi suhbat'}</button>
      </header>

      <div className="tutor__layout">
        <nav className="tutor__history" aria-label={ru ? 'История чатов' : 'Suhbatlar tarixi'}>
          <ul className="list-plain stack stack-sm">
            {sessions.map(session => (
              <li key={session.id} className="tutor__item">
                <button type="button" className="nav-item" aria-current={activeSessionId === session.id ? 'page' : undefined} onClick={() => setActiveSessionId(session.id)}>
                  <MessageSquare size={16} aria-hidden="true" /> <span className="truncate">{session.title}</span>
                </button>
                <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={ru ? `Удалить чат: ${session.title}` : `Suhbatni o‘chirish: ${session.title}`} onClick={(e) => deleteSession(e, session.id)}>
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <section className="tutor__chat panel panel--flush" aria-label={activeSession?.title}>
          <div className="tutor__log" role="log" aria-live="polite">
            {activeSession?.messages.map((msg, idx) => (
              <div key={idx} className={`msg msg--${msg.role === 'user' ? 'user' : 'ai'}`}>
                <span className="visually-hidden">{msg.role === 'user' ? (ru ? 'Вы:' : 'Siz:') : (ru ? 'Наставник:' : 'Ustoz:')}</span>
                <div className="msg__body prose"><ReactMarkdown>{msg.content}</ReactMarkdown></div>
              </div>
            ))}
            {isLoading && (
              <div className="msg msg--ai"><span className="cluster t-small t-muted"><span className="spinner" aria-hidden="true" /> {ru ? 'Наставник пишет…' : 'Ustoz yozmoqda…'}</span></div>
            )}
          </div>
          <form className="tutor__compose" onSubmit={(e) => { e.preventDefault(); sendMessage(); }}>
            <label className="visually-hidden" htmlFor="tutor-input">{ru ? 'Вопрос наставнику' : 'Ustozga savol'}</label>
            <input
              id="tutor-input"
              className="input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={ru ? 'Например: почему ответ B?' : 'Masalan: nega javob B?'}
              autoComplete="off"
            />
            <button type="submit" className="btn btn--primary" disabled={!input.trim() || isLoading}>
              <Send size={16} aria-hidden="true" /> <span>{ru ? 'Отправить' : 'Yuborish'}</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
