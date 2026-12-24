import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark, LogOut, ChevronLeft, ChevronRight, Pause, Play, Flag, Clock, AlertCircle, Grid3x3,
  CloudCheck, CloudOff, Loader2,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import HighlightableText from '../../components/exam/HighlightableText';
import MathText from '../../components/MathText';
import { translator } from '../../lib/i18n';
import { examErrorText } from '../../lib/examErrors';
import { saveBookmark } from '../../lib/studentQuestions';
import Modal from '../../components/ui/Modal';
import { LoadingState } from '../../components/ui/States';
import QuestionInput from '../../components/exam/questionTypes/QuestionInput';
import { TYPE_LABELS } from '../../components/exam/questionTypes/labels';
import { examApi, examPost, ExamApiError } from '../../lib/examApiClient';
import {
  answerForUi, buildResult, clockOffsetMs, dtmBlock, essayGrade, examSecondsLeft, formatClock, isAnswered, pauseSecondsLeft,
} from '../../lib/examLogic';
import { useExamAutosave, clearPending } from './useExamAutosave';
import ExamPdf from './ExamPdf';
import './Exam.css';

// The server owns the exam: its deadline (which moves only with a server-side pause), the
// saved answers, the submission and the score. This component shows that state, keeps a
// local copy of answers for the screen, and autosaves every change (useExamAutosave).
// localStorage keeps only the screen position, A-Level progress between papers, and the
// answers not yet acknowledged by the server.

function getExamKey(testId, customConfig) {
  if (customConfig?.isALevel) return `alevel:${(customConfig.papers || []).map((p) => p.id).join(',')}`;
  if (customConfig) return `custom:${(customConfig.questionIds || []).join(',') || 'random'}`;
  return `test:${testId}`;
}

const PROGRESS_TTL_MS = 6 * 60 * 60 * 1000;
const progressKey = (examKey) => `exam_progress:${examKey}`;
const resultKey = (examKey) => `exam_result:${examKey}`;

function readCached(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed.savedAt || Date.now() - parsed.savedAt > PROGRESS_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

function writeCached(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...value, savedAt: Date.now() }));
  } catch { /* quota or private mode: never let caching break the exam */ }
}

function clearExamCache(examKey) {
  localStorage.removeItem(progressKey(examKey));
  localStorage.removeItem(resultKey(examKey));
}

function readPendingForUi(sessionId) {
  try { return JSON.parse(localStorage.getItem(`exam_pending:${sessionId}`) || '{}') || {}; } catch { return {}; }
}

const NUMERIC_RE = /^[-+]?(\d+([.,]\d*)?|[.,]\d+)([eE][-+]?\d{1,3})?$/;

const SAVE_LABELS = { // [uz, ru]
  saving: ['Saqlanmoqda…', 'Сохраняем…'],
  saved: ['Saqlandi', 'Сохранено'],
  offline: ['Internet yo‘q: javoblar shu qurilmada saqlanmoqda', 'Нет интернета: ответы сохраняются на этом устройстве'],
  error: ['Saqlashda xato, qayta urinilmoqda', 'Не удалось сохранить, пробуем ещё раз'],
  closed: ['Imtihon yakunlangan', 'Экзамен завершён'],
};

export default function ExamLayout({ user, lang = 'uz', testId, customConfig, onExamComplete, onExit }) {
  const tx = translator(lang);
  const examKey = getExamKey(testId, customConfig);
  const [questions, setQuestions] = useState([]);
  const [testInfo, setTestInfo] = useState(null);
  const [hasPdf, setHasPdf] = useState(false); // of the paper this exam started with
  const [loading, setLoading] = useState(true);
  const [sessionId, setSessionId] = useState(null);
  const [retryCount, setRetryCount] = useState(0);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [flags, setFlags] = useState(new Set());          // this attempt's "review later" marks
  const [bookmarks, setBookmarks] = useState(new Set());  // saved questions (bookmarks table)

  // Server time. serverState.deadline is authoritative; offset maps device time to server time.
  const [serverState, setServerState] = useState(null);
  const offsetRef = useRef(0);
  const [clientDeadline, setClientDeadline] = useState(null); // custom tests: no server timer
  const [now, setNow] = useState(() => Date.now());
  const [pauseBusy, setPauseBusy] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [showGrid, setShowGrid] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [examNotice, setExamNotice] = useState(null);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showFlagged, setShowFlagged] = useState(false);
  const [showErrorReport, setShowErrorReport] = useState(false);
  const [reportMessage, setReportMessage] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  // Time on each question (ms), counted while it is on screen and the exam is running.
  const timeSpent = useRef({});
  const activeSince = useRef(null);

  // A-Level: each paper is submitted (and graded on the server) when it is finished.
  const [savedALevel] = useState(() => (customConfig?.isALevel ? readCached(progressKey(examKey)) : null));
  const [currentPaperIndex, setCurrentPaperIndex] = useState(() => savedALevel?.alevelPaperIndex || 0);
  const [isALevelBreak, setIsALevelBreak] = useState(() => !!savedALevel?.onBreak);
  const [allALevelResults, setAllALevelResults] = useState(() => savedALevel?.allALevelResults || []);
  const [isAiGrading, setIsAiGrading] = useState(false);

  const isTimedByServer = !!serverState?.deadline;
  const paused = !!serverState?.paused;

  const applyState = useCallback((state, sentAt, receivedAt) => {
    if (!state) return;
    if (sentAt && receivedAt && state.serverNow) offsetRef.current = clockOffsetMs(state.serverNow, sentAt, receivedAt);
    setServerState(state);
  }, []);

  const finishFromServer = useCallback(async (sid, meta) => {
    // The session is already completed (another tab, an earlier submit, or the time ran
    // out while away): show its stored result.
    const data = await examApi.review(sid);
    const resultObj = buildResult({ ...data, sessionId: sid }, meta);
    clearPending(sid);
    clearExamCache(examKey);
    onExamComplete(resultObj);
  }, [examKey, onExamComplete]);

  const autosave = useExamAutosave(sessionId, {
    enabled: !!sessionId && !submitting,
    onState: (state) => setServerState((prev) => ({ ...prev, ...state })),
    onClosed: (code) => {
      if (code === 'paused') { refreshState(); return; }
      if (code === 'expired') { handleSubmitRef.current({ auto: true }); return; }
      if (code === 'closed' && sessionId) {
        finishFromServer(sessionId, resultMeta()).catch(() => setExamNotice({ tone: 'error', text: tx('Imtihon yakunlangan. Natijani “Natijalarim” bo‘limida ko‘ring.', 'Экзамен завершён. Результат смотрите в разделе «Мои результаты».') }));
      }
    },
  });

  const resultMeta = () => ({
    subjectName: testInfo?.title || testInfo?.subject || customConfig?.subject || tx('Test', 'Тест'),
    testId: testId || testInfo?.id || null,
    examSystem: testInfo?.exam_system || (customConfig?.isALevel ? 'alevel' : (customConfig ? 'custom' : 'dtm')),
  });

  // Restores saved answers, flags and time from the server, then anything this device
  // had not sent yet (newer than the server copy).
  const restoreAnswers = useCallback((qs, saved, sid) => {
    const byId = new Map(qs.map((q) => [q.id, q]));
    const next = {};
    const nextFlags = new Set();
    for (const row of saved || []) {
      const q = byId.get(row.questionId);
      if (!q) continue;
      if (row.answer !== null && row.answer !== undefined) next[q.id] = answerForUi(q, row.answer);
      if (row.flagged) nextFlags.add(q.id);
      timeSpent.current[q.id] = Math.max(timeSpent.current[q.id] || 0, row.timeSpentMs || 0);
    }
    for (const item of Object.values(readPendingForUi(sid))) {
      const q = byId.get(item.questionId);
      if (!q) continue;
      if (item.answer === null || item.answer === undefined) delete next[q.id];
      else next[q.id] = answerForUi(q, item.answer);
      if (item.flagged) nextFlags.add(q.id); else nextFlags.delete(q.id);
    }
    setAnswers(next);
    setFlags(nextFlags);
  }, []);

  // Load the exam.
  useEffect(() => {
    let ignore = false;

    async function startServerExam(paperTestId) {
      const sentAt = Date.now();
      const start = await examApi.start(paperTestId);
      if (ignore) return null;
      setSessionId(start.sessionId);
      if (start.state) applyState(start.state, sentAt, Date.now());
      const qSent = Date.now();
      let qData;
      try {
        qData = await examApi.questions(start.sessionId);
      } catch (err) {
        if (err instanceof ExamApiError && err.code === 'completed') {
          await finishFromServer(start.sessionId, { subjectName: null, testId: paperTestId });
          return null;
        }
        throw err;
      }
      if (ignore) return null;
      if (qData.state) applyState(qData.state, qSent, Date.now());
      setHasPdf(qData.hasPdf === true);
      setQuestions(qData.questions || []);
      // Never a silent surprise: say so when the test holds fewer questions than announced.
      const served = qData.questions?.length || 0;
      if (qData.declaredCount > served) {
        setExamNotice({ tone: 'warning', text: tx(`Bu testda hozircha ${served} ta savol bor (e’lon qilingani: ${qData.declaredCount}). Natija shu savollar bo‘yicha hisoblanadi.`, `В этом тесте пока вопросов: ${served} (заявлено: ${qData.declaredCount}). Результат считается по ним.`) });
      }
      restoreAnswers(qData.questions || [], qData.saved, start.sessionId);
      return start.sessionId;
    }

    async function loadData() {
      if (isALevelBreak) { setLoading(false); return; } // the next paper starts after the break
      try {
        setLoading(true);
        const cachedResult = readCached(resultKey(examKey));
        if (cachedResult) {
          setLoading(false);
          onExamComplete(cachedResult.examResult);
          return;
        }
        const cachedProgress = readCached(progressKey(examKey));

        if (customConfig?.isALevel) {
          const paper = customConfig.papers[currentPaperIndex];
          setTestInfo({ ...paper, exam_system: 'alevel' });
          const sid = await startServerExam(paper.id);
          if (sid && cachedProgress?.sessionId === sid) setCurrentIndex(cachedProgress.currentIndex || 0);
        } else if (customConfig) {
          setTestInfo({ subject: customConfig.subject, duration_minutes: customConfig.duration_minutes });
          // After a reload the test goes on in the session it was started in.
          let sid = cachedProgress?.sessionId || null;
          let saved = [];
          if (sid) {
            try {
              const running = await examApi.state(sid);
              if (running.state?.status === 'completed') { await finishFromServer(sid, resultMeta()); return; }
              if (running.state?.status === 'in_progress') saved = running.saved || []; else sid = null;
            } catch (err) {
              if (err.status !== 403 && err.status !== 404) throw err; // do not start over: the answers are there
              sid = null;
            }
          }
          if (!sid) sid = (await examPost('/api/start-practice', { questionIds: customConfig.questionIds })).sessionId;
          if (ignore) return;
          setSessionId(sid);
          const { data: qData, error: qError } = await supabase.rpc('get_practice_questions', { p_session_id: sid });
          if (qError) throw qError;
          if (ignore) return;
          setQuestions(qData || []);
          const served = qData?.length || 0;
          if (served > 0 && customConfig.requestedCount > served) {
            setExamNotice({ tone: 'warning', text: tx(`Tanlangan shartlarga mos ${served} ta savol topildi (siz so‘ragan: ${customConfig.requestedCount}). Test shu savollardan tuzildi.`, `Подходящих вопросов нашлось ${served} (вы просили: ${customConfig.requestedCount}). Тест составлен из них.`) });
          }
          restoreAnswers(qData || [], saved, sid);
          // A custom test has no server deadline; its timer is kept on this device.
          const sameSession = cachedProgress?.sessionId === sid;
          setClientDeadline(sameSession && cachedProgress.clientDeadline
            ? cachedProgress.clientDeadline
            : Date.now() + (customConfig.duration_minutes || 60) * 60_000);
          if (sameSession) setCurrentIndex(cachedProgress.currentIndex || 0);
        } else if (testId) {
          const { data: testData } = await supabase.from('mock_tests').select('*').eq('id', testId).single();
          if (ignore) return;
          if (testData) setTestInfo(testData);
          const sid = await startServerExam(testId);
          if (sid && cachedProgress?.sessionId === sid) setCurrentIndex(cachedProgress.currentIndex || 0);
        }
      } catch (error) {
        console.error('Error loading test', error);
        if (!ignore) setTestInfo((prev) => ({ ...(prev || {}), error }));
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    if (testId || customConfig) loadData();
    return () => { ignore = true; };
    // By examKey: customConfig is a new object on every render after a reload, and loading
    // again would throw away the answers on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examKey, user?.id, currentPaperIndex, isALevelBreak, retryCount]);

  useEffect(() => {
    if (!user?.id) return undefined;
    let ignore = false;
    supabase.from('bookmarks').select('question_id').eq('user_id', user.id)
      .then(({ data }) => { if (!ignore && data) setBookmarks(new Set(data.map((b) => b.question_id))); });
    return () => { ignore = true; };
  }, [user?.id]);

  // Screen position (and A-Level progress) survives a reload.
  useEffect(() => {
    if (!sessionId || loading || isALevelBreak) return;
    writeCached(progressKey(examKey), {
      sessionId,
      currentIndex,
      clientDeadline: clientDeadline || undefined,
      alevelPaperIndex: customConfig?.isALevel ? currentPaperIndex : undefined,
      allALevelResults: customConfig?.isALevel ? allALevelResults : undefined,
    });
  }, [sessionId, currentIndex, loading, examKey, customConfig, currentPaperIndex, allALevelResults, clientDeadline, isALevelBreak]);

  // One clock tick per second drives the timer display.
  useEffect(() => {
    if (loading || submitting) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [loading, submitting]);

  const refreshState = useCallback(async () => {
    if (!sessionId || !isTimedByServer) return;
    const sentAt = Date.now();
    try {
      const data = await examApi.state(sessionId);
      applyState(data.state, sentAt, Date.now());
      if (data.state?.status === 'completed') finishFromServer(sessionId, resultMeta()).catch(() => {});
    } catch { /* keep the last known state; the next tick retries */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, isTimedByServer, applyState]);

  // Re-read the server clock when the tab comes back (a sleeping device stops timers).
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') refreshState(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refreshState]);

  const timeLeft = isTimedByServer
    ? examSecondsLeft(serverState, offsetRef.current, now)
    : clientDeadline ? Math.max(0, Math.ceil((clientDeadline - now) / 1000)) : null;
  const pauseLeft = paused ? pauseSecondsLeft(serverState, offsetRef.current, now) : 0;
  const totalSeconds = (testInfo?.duration_minutes || customConfig?.duration_minutes || 0) * 60;

  // Time is up: submit. The server grades what it has if this request is late.
  useEffect(() => {
    if (loading || submitting || paused || timeLeft === null || questions.length === 0) return;
    if (timeLeft <= 0) handleSubmitRef.current({ auto: true });
  }, [timeLeft, loading, submitting, paused, questions.length]);

  // A pause that used up its allowance ends on the server by itself; pick that up.
  useEffect(() => {
    if (paused && pauseLeft <= 0) refreshState();
  }, [paused, pauseLeft, refreshState]);

  // Warn before closing the tab mid-exam (answers are saved, but the clock keeps running).
  useEffect(() => {
    if (loading || submitting || !sessionId) return undefined;
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [loading, submitting, sessionId]);

  // ---- time per question ----
  const stopClock = useCallback(() => {
    const q = questions[currentIndex];
    if (q && activeSince.current) {
      timeSpent.current[q.id] = (timeSpent.current[q.id] || 0) + (Date.now() - activeSince.current);
    }
    activeSince.current = null;
  }, [questions, currentIndex]);

  useEffect(() => {
    if (loading || paused || submitting) return undefined;
    activeSince.current = Date.now();
    return () => stopClock();
  }, [currentIndex, loading, paused, submitting, stopClock]);

  const timeFor = (qid) => {
    const running = questions[currentIndex]?.id === qid && activeSince.current ? Date.now() - activeSince.current : 0;
    return (timeSpent.current[qid] || 0) + running;
  };

  // ---- answers and flags ----
  const sendItem = (q, value, flagged) => {
    if (!q || !sessionId) return;
    if (q.question_type === 'numeric' && value !== null && value !== undefined && !NUMERIC_RE.test(String(value).trim())) return;
    autosave.queue(q.id, { answer: isAnswered(q, value) ? value : null, flagged, timeSpentMs: timeFor(q.id) });
  };

  const setAnswer = (q, value) => {
    if (paused || submitting) return;
    setAnswers((prev) => {
      const next = { ...prev };
      if (value === null || value === undefined || value === '') delete next[q.id]; else next[q.id] = value;
      return next;
    });
    sendItem(q, value, flags.has(q.id));
  };

  const toggleFlag = (q) => {
    const on = !flags.has(q.id);
    setFlags((prev) => {
      const next = new Set(prev);
      if (on) next.add(q.id); else next.delete(q.id);
      return next;
    });
    sendItem(q, answers[q.id] ?? null, on);
  };

  const goTo = (index) => {
    if (index < 0 || index >= questions.length) return;
    const q = questions[currentIndex];
    stopClock();
    // Record time on the question being left (with its current answer and flag).
    if (q && (timeSpent.current[q.id] || 0) > 1000) sendItem(q, answers[q.id] ?? null, flags.has(q.id));
    setCurrentIndex(index);
  };

  const toggleBookmark = async (questionId) => {
    const isBookmarked = bookmarks.has(questionId);
    setBookmarks((prev) => {
      const next = new Set(prev);
      if (isBookmarked) next.delete(questionId); else next.add(questionId);
      return next;
    });
    try {
      await saveBookmark(supabase, user.id, questionId, !isBookmarked);
    } catch (err) {
      console.error('Failed to toggle bookmark', err);
      setBookmarks((prev) => {
        const next = new Set(prev);
        if (isBookmarked) next.add(questionId); else next.delete(questionId);
        return next;
      });
      setExamNotice({ tone: 'warning', text: tx('Savolni saqlab bo‘lmadi. Qayta urinib ko‘ring.', 'Не удалось изменить закладку. Попробуйте ещё раз.') });
    }
  };

  // ---- pause ----
  const togglePause = async () => {
    if (!sessionId || pauseBusy || !isTimedByServer) return;
    setPauseBusy(true);
    const sentAt = Date.now();
    try {
      const data = paused ? await examApi.resume(sessionId) : await examApi.pause(sessionId);
      applyState(data.state, sentAt, Date.now());
    } catch (err) {
      setExamNotice({ tone: 'warning', text: err.code === 'pause_limit' ? tx('Pauza limiti tugagan (2 marta, jami 5 daqiqa).', 'Паузы закончились (2 раза, всего 5 минут).') : examErrorText(err, lang) });
    } finally {
      setPauseBusy(false);
    }
  };

  // ---- submit ----
  const gradeEssay = async (essayQuestion, essayText) => {
    try {
      const apiUrl = import.meta.env.VITE_API_URL || (window.location.hostname === 'localhost' ? 'http://localhost:3001' : '');
      const { data: auth } = await supabase.auth.getSession();
      const response = await fetch(`${apiUrl}/api/grade-essay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.session?.access_token || ''}` },
        body: JSON.stringify({
          sessionId, topic: essayQuestion.text || 'Mavzu kiritilmagan', essay: essayText, lang,
          essayType: testInfo?.exam_system === 'ielts' ? 'ielts_task2' : 'onatili',
        }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return essayGrade(await response.json(), testInfo?.exam_system);
    } catch (err) {
      console.error('Essay grading error:', err);
      return null;
    }
  };

  const submitToServer = async () => {
    stopClock();
    // Changes the autosave has not sent yet: a mark or the time of the question on screen.
    const q = questions[currentIndex];
    if (q) sendItem(q, answers[q.id] ?? null, flags.has(q.id));
    const unsent = Object.values(autosave.pendingItems()).slice(0, 200);
    if (unsent.length) await examApi.save(sessionId, unsent).catch(() => {}); // the answers go with the submission too
    const data = await examApi.submit(sessionId, answers);
    if (data.alreadySubmitted) return { ...(await examApi.review(sessionId)), sessionId };
    return data;
  };

  const handleSubmit = async ({ auto = false } = {}) => {
    if (submittingRef.current || isAiGrading || !sessionId) return;
    submittingRef.current = true;
    setSubmitting(true);
    if (auto) setExamNotice({ tone: 'warning', text: tx('Vaqt tugadi. Javoblaringiz topshirilmoqda…', 'Время вышло. Отправляем ваши ответы…') });

    try {
      if (customConfig?.isALevel) {
        setIsAiGrading(true);
        const data = await submitToServer();
        const paper = customConfig.papers[currentPaperIndex];
        const newResults = [...allALevelResults, {
          paperId: paper?.id, sessionId, score: Number(data.score) || 0, maxScore: Number(data.maxScore) || 0,
          gradedQuestions: data.gradedQuestions || [], correctCount: Number(data.correctCount) || 0,
          unansweredCount: Number(data.unansweredCount) || 0, timeSpentSeconds: data.timeSpentSeconds ?? 0,
        }];
        setAllALevelResults(newResults);
        clearPending(sessionId);
        if (currentPaperIndex < customConfig.papers.length - 1) {
          writeCached(progressKey(examKey), { sessionId: null, currentIndex: 0, alevelPaperIndex: currentPaperIndex + 1, allALevelResults: newResults, onBreak: true });
          // The finished paper is put away: its clock must not submit the next one.
          setSessionId(null);
          setServerState(null);
          setAnswers({});
          setFlags(new Set());
          timeSpent.current = {};
          setCurrentIndex(0);
          setCurrentPaperIndex((p) => p + 1);
          setIsAiGrading(false);
          setShowReviewModal(false);
          setExamNotice(null);
          setIsALevelBreak(true);
          submittingRef.current = false;
          setSubmitting(false);
          return;
        }
        const combined = {
          score: newResults.reduce((s, r) => s + r.score, 0),
          maxScore: newResults.reduce((s, r) => s + r.maxScore, 0),
          correctCount: newResults.reduce((s, r) => s + r.correctCount, 0),
          unansweredCount: newResults.reduce((s, r) => s + r.unansweredCount, 0),
          timeSpentSeconds: newResults.reduce((s, r) => s + (r.timeSpentSeconds || 0), 0),
          gradedQuestions: newResults.flatMap((r) => r.gradedQuestions),
        };
        const resultObj = buildResult(combined, {
          subjectName: `A-Level Mathematics (${customConfig.level}) - ${customConfig.combo}`,
          testId: customConfig.papers[0].id, examSystem: 'alevel',
        });
        resultObj.sessionIds = newResults.map((r) => r.sessionId);
        setShowReviewModal(false);
        writeCached(resultKey(examKey), { examResult: resultObj });
        localStorage.removeItem(progressKey(examKey));
        setIsAiGrading(false);
        onExamComplete(resultObj);
        return;
      }

      const essayQuestion = questions.find((q) => q.question_type === 'essay');
      const essayText = essayQuestion ? (answers[essayQuestion.id] || '') : '';
      const shouldGradeEssay = !!essayQuestion && essayText.trim().length > 30;
      if (shouldGradeEssay) setIsAiGrading(true);

      // Essay grading (AI) and server grading are independent: run them together.
      const [data, essay] = await Promise.all([
        submitToServer(),
        shouldGradeEssay ? gradeEssay(essayQuestion, essayText) : Promise.resolve(null),
      ]);
      setIsAiGrading(false);
      const resultObj = buildResult({ ...data, sessionId }, { ...resultMeta(), essay });
      // The server records an automatic submission in time like any other; say why it ended.
      if (auto) resultObj.submitReason = 'timeout';
      setShowReviewModal(false);
      clearPending(sessionId);
      writeCached(resultKey(examKey), { examResult: resultObj });
      localStorage.removeItem(progressKey(examKey));
      onExamComplete(resultObj);
    } catch (error) {
      console.error(error);
      setIsAiGrading(false);
      submittingRef.current = false;
      setSubmitting(false);
      setExamNotice({ tone: 'error', text: `${examErrorText(error, lang)} ${tx('Javoblaringiz saqlangan, qayta topshiring.', 'Ваши ответы сохранены, отправьте ещё раз.')}` });
    }
  };
  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;

  const submitErrorReport = async () => {
    if (!reportMessage.trim()) return;
    setIsSubmittingReport(true);
    try {
      const q = questions[currentIndex];
      const { error } = await supabase.from('error_reports').insert([{
        test_id: testId || testInfo?.id || null, question_id: q ? q.id : null, user_id: user?.id, message: reportMessage.trim(),
      }]);
      if (error) throw error;
      setExamNotice({ tone: 'success', text: tx('Xabaringiz yuborildi. Rahmat!', 'Сообщение отправлено. Спасибо!') });
      setShowErrorReport(false);
      setReportMessage('');
    } catch (err) {
      console.error('Error report failed:', err);
      setExamNotice({ tone: 'error', text: tx('Xabarni yuborib bo‘lmadi. Qayta urinib ko‘ring.', 'Не удалось отправить сообщение. Попробуйте ещё раз.') });
    } finally {
      setIsSubmittingReport(false);
    }
  };

  // Leave now, continue later: the server keeps the session and its answers; its clock
  // keeps running.
  const handleLeave = async () => {
    await autosave.flush();
    onExit();
  };

  // End this attempt without a result.
  const handleAbandon = async () => {
    if (sessionId) {
      try { await examApi.abandon(sessionId); } catch { /* the session expires on its own */ }
      clearPending(sessionId);
    }
    clearExamCache(examKey);
    onExit();
  };

  const counts = useMemo(() => {
    const answered = questions.filter((q) => isAnswered(q, answers[q.id])).length;
    return { answered, unanswered: questions.length - answered, flagged: questions.filter((q) => flags.has(q.id)).length };
  }, [questions, answers, flags]);

  // ---------- render ----------

  if (loading) return <div className="exam-state"><LoadingState label={tx('Savollar yuklanmoqda…', 'Загружаем вопросы…')} /></div>;

  if (isAiGrading) {
    return (
      <div className="exam-state">
        <div className="state state--center" role="status" aria-live="polite">
          <span className="spinner spinner--lg" aria-hidden="true" />
          <p className="state__title">{tx('Javoblar tekshirilmoqda', 'Проверяем ответы')}</p>
          <p className="state__body">{tx('Natija serverda hisoblanmoqda. Esse bo‘lsa, u sun’iy intellekt tomonidan baholanadi.', 'Результат считается на сервере. Эссе, если оно есть, оценит ИИ.')}</p>
        </div>
      </div>
    );
  }

  if (isALevelBreak) {
    return (
      <div className="exam-state">
        <div className="state state--center">
          <h1 className="t-page">{tx('Tanaffus vaqti', 'Перерыв')}</h1>
          <p className="state__body">{tx(`${customConfig?.papers[currentPaperIndex - 1]?.title} qismi yakunlandi. Tayyor bo‘lganingizda keyingi qismni boshlang.`, `Часть «${customConfig?.papers[currentPaperIndex - 1]?.title}» завершена. Начните следующую, когда будете готовы.`)}</p>
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={() => { setLoading(true); setIsALevelBreak(false); }}
          >
            {tx('Keyingi qismga o‘tish', 'К следующей части')}
          </button>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    const failure = testInfo?.error;
    const notReady = failure?.code === 'test_not_ready';
    const refused = ['account_unavailable', 'subscription_required'].includes(failure?.code);
    // The server could not read this exam just now (503). Nothing is lost, so nothing is cleared.
    const unavailable = failure?.code === 'retry';
    const isSessionError = !!failure && /expired|invalid|over/i.test(failure.message);
    return (
      <div className="exam-state">
        <div className="state state--center">
          <p className="state__title">{unavailable ? tx('Test hozir ochilmadi', 'Тест сейчас не открылся')
            : notReady ? tx('Test hali tayyor emas', 'Тест ещё не готов')
            : isSessionError ? tx('Sessiya muddati tugagan', 'Время сессии вышло')
            : failure ? tx('Testni ochib bo‘lmadi', 'Не удалось открыть тест')
            : tx('Savollar topilmadi', 'Вопросов нет')}</p>
          <p className="state__body">
            {unavailable
              ? tx('Server vaqtincha javob bermadi. Test o‘zgarmadi, saqlangan javoblaringiz joyida. Birozdan keyin qayta urinib ko‘ring.', 'Сервер временно не отвечает. Тест не изменился, сохранённые ответы на месте. Попробуйте ещё раз чуть позже.')
              : notReady
              ? tx('Bu testning savollari tekshirilmoqda. Birozdan keyin qayta urinib ko‘ring yoki boshqa testni tanlang.', 'Вопросы этого теста ещё проверяются. Попробуйте позже или выберите другой тест.')
              : isSessionError
              ? tx('Imtihon sessiyasi muddati tugagan. Yangi sessiya boshlash uchun qayta urinib ko‘ring.', 'Время этой попытки вышло. Попробуйте ещё раз, чтобы начать новую.')
              : failure ? examErrorText(failure, lang) : tx('Bu test uchun hali savollar kiritilmagan yoki yuklashda xatolik bo‘ldi.', 'Для этого теста пока нет вопросов, или они не загрузились.')}
          </p>
          <div className="cluster" style={{ justifyContent: 'center' }}>
            {!refused && <button
              type="button"
              className="btn btn--primary"
              onClick={() => { if (!failure || isSessionError) clearExamCache(examKey); setTestInfo(null); setQuestions([]); setLoading(true); setRetryCount((c) => c + 1); }}
            >
              {tx('Qayta urinish', 'Повторить')}
            </button>}
            <button type="button" onClick={onExit} className="btn">{tx('Orqaga qaytish', 'Назад')}</button>
          </div>
        </div>
      </div>
    );
  }

  const currentQ = questions[currentIndex];
  const progressPercent = Math.round((counts.answered / questions.length) * 100);
  const timerPercent = totalSeconds > 0 && timeLeft !== null ? (timeLeft / totalSeconds) * 100 : 100;
  const lowTime = timeLeft !== null && timeLeft <= 5 * 60;
  const pausesLeft = serverState ? Math.max(0, (serverState.maxPauses || 0) - (serverState.pauseCount || 0)) : 0;
  const pauseBlocked = !paused && (!isTimedByServer || pausesLeft <= 0 || (serverState.pausedSeconds || 0) >= (serverState.pauseAllowanceSeconds || 0));
  const saveLabel = SAVE_LABELS[autosave.status] && tx(...SAVE_LABELS[autosave.status]);
  const typeLabel = currentQ ? TYPE_LABELS[currentQ.question_type || 'mcq'] && tx(...TYPE_LABELS[currentQ.question_type || 'mcq']) : null;

  const dtmSection = () => {
    const mains = (testInfo.subject || '').split('|');
    return [
      tx('Majburiy: ona tili', 'Обязательный: родной язык'),
      tx('Majburiy: matematika', 'Обязательный: математика'),
      tx('Majburiy: O‘zbekiston tarixi', 'Обязательный: история Узбекистана'),
      tx(`Asosiy fan: ${mains[0] || '1-asosiy fan'}`, `Профильный: ${mains[0] || 'предмет 1'}`),
      tx(`Asosiy fan: ${mains[1] || '2-asosiy fan'}`, `Профильный: ${mains[1] || 'предмет 2'}`),
    ][dtmBlock(currentIndex)] || tx('DTM testi', 'Тест ДТМ');
  };

  const answerGrid = (onPick, showCurrent) => (
    <div className="qgrid" role="list">
      {questions.map((q, i) => {
        const answered = isAnswered(q, answers[q.id]);
        const flagged = flags.has(q.id);
        return (
          <button
            key={q.id}
            type="button"
            role="listitem"
            className="qgrid__cell fig"
            data-answered={answered || undefined}
            data-flag={flagged || undefined}
            aria-current={showCurrent && i === currentIndex ? 'step' : undefined}
            aria-label={`${tx(`${i + 1}-savol`, `Вопрос ${i + 1}`)}, ${answered ? tx('javob berilgan', 'есть ответ') : tx('javob berilmagan', 'нет ответа')}${flagged ? tx(', qayta ko‘rish uchun belgilangan', ', отмечен для повтора') : ''}`}
            onClick={() => onPick(i)}
          >
            {i + 1}
          </button>
        );
      })}
    </div>
  );

  const legend = (
    <ul className="qlegend list-plain t-xs t-muted">
      <li><span className="qlegend__key" data-answered="true" aria-hidden="true" /> {tx('Javob berilgan', 'Есть ответ')}</li>
      <li><span className="qlegend__key" aria-hidden="true" /> {tx('Javob berilmagan', 'Нет ответа')}</li>
      <li><span className="qlegend__key" data-flag="true" aria-hidden="true" /> {tx('Qayta ko‘rish', 'Повторить')}</li>
    </ul>
  );

  const compactSheetInput = (q, idx) => {
    const type = q.question_type || 'mcq';
    if (['mcq', 'matching', 'true_false'].includes(type) && Array.isArray(q.options)) {
      return (
        <div className="groove" role="radiogroup" aria-label={tx(`${idx + 1}-savol variantlari`, `Варианты вопроса ${idx + 1}`)}>
          {q.options.map((_, oIdx) => (
            <button key={oIdx} type="button" role="radio" aria-checked={answers[q.id] === oIdx} aria-pressed={answers[q.id] === oIdx} onClick={() => setAnswer(q, oIdx)} disabled={paused}>
              {String.fromCharCode(65 + oIdx)}
            </button>
          ))}
        </div>
      );
    }
    return <QuestionInput question={q} value={answers[q.id]} onChange={(v) => setAnswer(q, v)} number={idx + 1} lang={lang} />;
  };

  return (
    <div className="exam">
      <header className="exam__bar">
        <div className="exam__id">
          <img className="wordmark__mark" src="/logo-189-ink.png" alt="" width="213" height="120" />
          <div className="exam__title">
            <span className="t-strong truncate">{testInfo?.title || testInfo?.subject || tx('Imtihon', 'Экзамен')}</span>
            {testInfo?.exam_system === 'dtm' && !hasPdf && <span className="t-xs t-muted">{dtmSection()}</span>}
          </div>
        </div>

        <div className="exam__timer" data-low={lowTime || undefined}>
          <Clock size={16} aria-hidden="true" />
          <span className="fig exam__time" role="timer" aria-live="off" aria-label={timeLeft === null ? tx('Vaqt cheklanmagan', 'Без ограничения времени') : tx(`Qolgan vaqt ${formatClock(timeLeft)}`, `Осталось ${formatClock(timeLeft)}`)} data-testid="exam-timer">
            {timeLeft === null ? '—' : formatClock(timeLeft)}
          </span>
          {isTimedByServer && (
            <button
              type="button"
              className="btn btn--icon btn--ghost btn--sm"
              onClick={togglePause}
              disabled={pauseBusy || (pauseBlocked && !paused)}
              aria-pressed={paused}
              aria-label={paused ? tx('Davom ettirish', 'Продолжить') : tx(`Pauza (yana ${pausesLeft} marta mumkin)`, `Пауза (осталось: ${pausesLeft})`)}
              title={pauseBlocked && !paused ? tx('Pauza limiti tugagan (2 marta, jami 5 daqiqa)', 'Паузы закончились (2 раза, всего 5 минут)') : undefined}
              data-testid="pause-button"
            >
              {paused ? <Play size={16} /> : <Pause size={16} />}
            </button>
          )}
          <span className="meter exam__meter" aria-hidden="true"><span style={{ '--v': Math.max(0, Math.min(1, timerPercent / 100)) }} /></span>
        </div>

        <div className="exam__tools">
          {saveLabel && (
            <span className="exam__save t-xs" data-status={autosave.status} role="status" aria-live="polite" data-testid="save-status">
              {autosave.status === 'saved' && <CloudCheck size={14} aria-hidden="true" />}
              {(autosave.status === 'offline' || autosave.status === 'error') && <CloudOff size={14} aria-hidden="true" />}
              {autosave.status === 'saving' && <Loader2 size={14} aria-hidden="true" className="exam__spin" />}
              <span className="exam__tool-label">{saveLabel}</span>
            </span>
          )}
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowFlagged(true)}>
            <Flag size={16} aria-hidden="true" /> <span className="exam__tool-label">{tx('Belgilanganlar', 'Отмеченные')}</span>{counts.flagged > 0 && <span className="fig"> {counts.flagged}</span>}
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowErrorReport(true)}>
            <AlertCircle size={16} aria-hidden="true" /> <span className="exam__tool-label">{tx('Xato haqida', 'Об ошибке')}</span>
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowExitConfirm(true)}>
            <LogOut size={16} aria-hidden="true" /> <span className="exam__tool-label">{tx('Chiqish', 'Выйти')}</span>
          </button>
        </div>
      </header>

      {examNotice && (
        <div className={`notice notice--${examNotice.tone} exam__paused`} role={examNotice.tone === 'error' ? 'alert' : 'status'}>
          <p>{examNotice.text}</p>
          <button type="button" className="btn btn--ghost btn--sm" style={{ marginLeft: 'auto' }} onClick={() => setExamNotice(null)}>{tx('Yopish', 'Закрыть')}</button>
        </div>
      )}

      {paused ? (
        <div className="exam-state" data-testid="pause-screen">
          <div className="state state--center" role="status">
            <Pause size={28} aria-hidden="true" />
            <p className="state__title">{tx('Pauza', 'Пауза')}</p>
            <p className="state__body">
              {tx('Taymer to‘xtatilgan va savollar yashirilgan. Pauza vaqti qoldi:', 'Таймер остановлен, вопросы скрыты. Осталось паузы:')} <span className="fig t-strong">{formatClock(pauseLeft)}</span>.{' '}
              {tx('Vaqt tugasa, imtihon o‘zi davom etadi.', 'Когда она закончится, экзамен продолжится сам.')}
            </p>
            <button type="button" className="btn btn--primary btn--lg" onClick={togglePause} disabled={pauseBusy}>
              <Play size={16} aria-hidden="true" /> {tx('Davom ettirish', 'Продолжить')}
            </button>
          </div>
        </div>
      ) : hasPdf ? (
        <div className="exam__pdf">
          <div className="exam__paper">
            <ExamPdf sessionId={sessionId} lang={lang} />
          </div>
          <section className="exam__sheet" aria-label={tx('Javoblar varaqasi', 'Бланк ответов')}>
            <h2 className="t-title t-strong">{tx('Javoblar varaqasi', 'Бланк ответов')}</h2>
            <ol className="list-plain stack">
              {questions.map((q, idx) => (
                <li key={q.id} className="exam__sheet-row">
                  <div className="t-strong">
                    {q.text && q.text.replace(/<[^>]+>/g, '').trim() !== '' ? <MathText>{q.text}</MathText> : tx(`Savol ${idx + 1}`, `Вопрос ${idx + 1}`)}
                  </div>
                  {compactSheetInput(q, idx)}
                </li>
              ))}
            </ol>
            <button type="button" className="btn btn--primary btn--lg btn--block btn-submit-exam" onClick={() => setShowReviewModal(true)} disabled={submitting}>
              <Flag size={16} aria-hidden="true" /> {tx('Imtihonni yakunlash', 'Завершить экзамен')}
            </button>
          </section>
        </div>
      ) : (
        <div className="exam__body">
          <main className="exam__main">
            <div className="exam__progress">
              <span className="t-small"><span className="fig t-strong">{currentIndex + 1}</span> <span className="t-muted">/ {questions.length}</span></span>
              <span className="meter" aria-hidden="true"><span style={{ '--v': progressPercent / 100 }} /></span>
              <span className="t-xs t-muted"><span className="fig">{counts.answered}</span> {tx('javob berilgan', 'с ответом')}</span>
            </div>

            {currentQ && (
              <article className="exam__q" aria-labelledby={`q-${currentQ.id}`}>
                <div className="exam__q-head">
                  <h1 id={`q-${currentQ.id}`} className="t-small t-muted">
                    {currentQ.question_type === 'essay' ? tx('Esse', 'Эссе') : tx(`${currentIndex + 1}-savol`, `Вопрос ${currentIndex + 1}`)}
                    {typeLabel && currentQ.question_type !== 'essay' && `, ${typeLabel}`}
                  </h1>
                  <div className="cluster" style={{ gap: 'var(--space-2xs)' }}>
                    <button type="button" className="btn btn--ghost btn--sm" aria-pressed={flags.has(currentQ.id)} onClick={() => toggleFlag(currentQ)} data-testid="flag-button">
                      <Flag size={16} fill={flags.has(currentQ.id) ? 'currentColor' : 'none'} aria-hidden="true" />
                      {flags.has(currentQ.id) ? tx('Belgilangan', 'Отмечен') : tx('Qayta ko‘rish', 'Повторить')}
                    </button>
                    {currentQ.question_type !== 'essay' && user && (
                      <button type="button" className="btn btn--ghost btn--sm btn--icon" aria-pressed={bookmarks.has(currentQ.id)} aria-label={bookmarks.has(currentQ.id) ? tx('Saqlanganlardan olib tashlash', 'Убрать из закладок') : tx('Saqlanganlarga qo‘shish', 'Добавить в закладки')} title={tx('Saqlanganlar', 'Закладки')} onClick={() => toggleBookmark(currentQ.id)}>
                        <Bookmark size={16} fill={bookmarks.has(currentQ.id) ? 'currentColor' : 'none'} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {currentQ.question_type === 'essay' ? (
                  <div className="stack stack-sm">
                    <p className="exam__q-text t-strong">{tx('Mavzu:', 'Тема:')} {currentQ.text}</p>
                    <p className="t-small t-muted">{tx('Fikringizni erkin bayon qiling. Topshirganingizdan keyin esse AI tomonidan taxminiy baholanadi. Bu baho test ballidan alohida ko‘rsatiladi.', 'Излагайте мысли свободно. После сдачи ИИ приблизительно оценит эссе. Эта оценка показывается отдельно от балла за тест.')}</p>
                  </div>
                ) : (
                  <HighlightableText text={currentQ.text} id={currentQ.id} className="exam__q-text exam-q-text" lang={lang} />
                )}

                {currentQ.image_url && <img src={currentQ.image_url} alt={tx(`${currentIndex + 1}-savol rasmi`, `Рисунок к вопросу ${currentIndex + 1}`)} className="exam__q-img" />}

                <QuestionInput
                  question={currentQ}
                  value={answers[currentQ.id]}
                  onChange={(v) => setAnswer(currentQ, v)}
                  labelledBy={`q-${currentQ.id}`}
                  number={currentIndex + 1}
                  lang={lang}
                />
              </article>
            )}

            <div className="exam__controls">
              <button type="button" className="btn" disabled={currentIndex === 0} onClick={() => goTo(currentIndex - 1)}>
                <ChevronLeft size={16} aria-hidden="true" /> {tx('Oldingi', 'Назад')}
              </button>
              {currentIndex === questions.length - 1 ? (
                <button type="button" className="btn btn--primary" onClick={() => setShowReviewModal(true)}>
                  <Flag size={16} aria-hidden="true" /> {tx('Tekshirish va topshirish', 'Проверить и сдать')}
                </button>
              ) : (
                <button type="button" className="btn btn--primary" onClick={() => goTo(currentIndex + 1)}>
                  {tx('Keyingi', 'Далее')} <ChevronRight size={16} aria-hidden="true" />
                </button>
              )}
              <button type="button" className="btn exam__grid-toggle" aria-expanded={showGrid} onClick={() => setShowGrid((v) => !v)}>
                <Grid3x3 size={16} aria-hidden="true" /> {tx('Savollar', 'Вопросы')}
              </button>
            </div>
          </main>

          {showGrid && <div className="exam__scrim" onClick={() => setShowGrid(false)} aria-hidden="true" />}
          <aside className="exam__side" data-open={showGrid || undefined} aria-label={tx('Savollar jadvali', 'Список вопросов')}>
            <div className="exam__side-head">
              <h2 className="t-small t-strong">{tx('Savollar', 'Вопросы')}</h2>
              <span className="t-xs t-muted"><span className="fig">{progressPercent}%</span> {tx('bajarildi', 'готово')}</span>
              <button type="button" className="btn btn--ghost btn--sm exam__side-close" onClick={() => setShowGrid(false)}>{tx('Yopish', 'Закрыть')}</button>
            </div>
            {answerGrid((i) => { goTo(i); setShowGrid(false); }, true)}
            {legend}
            <button type="button" className="btn btn--primary btn--block btn-submit-exam" onClick={() => setShowReviewModal(true)} disabled={submitting}>
              <Flag size={16} aria-hidden="true" /> {tx('Imtihonni yakunlash', 'Завершить экзамен')}
            </button>
            <p className="help">{tx('Javoblar serverga avtomatik saqlanadi. Sahifa yangilansa yoki internet uzilsa ham yo‘qolmaydi.', 'Ответы сохраняются на сервере автоматически и не пропадут при обновлении страницы или обрыве связи.')}</p>
          </aside>
        </div>
      )}

      <Modal open={showFlagged} onClose={() => setShowFlagged(false)} title={tx(`Qayta ko‘rish uchun belgilangan (${counts.flagged})`, `Отмечены для повтора (${counts.flagged})`)} labelClose={tx('Yopish', 'Закрыть')} width="420px">
        {counts.flagged === 0 ? (
          <p className="t-muted">{tx('Belgilangan savol yo‘q. Savol yonidagi “Qayta ko‘rish”ni bosing.', 'Отмеченных вопросов нет. Нажмите «Повторить» рядом с вопросом.')}</p>
        ) : (
          <ul className="list-plain stack stack-sm">
            {questions.map((q, i) => (flags.has(q.id) ? (
              <li key={q.id}>
                <button type="button" className="menu__item" onClick={() => { goTo(i); setShowFlagged(false); }}>
                  {tx(`${i + 1}-savol`, `Вопрос ${i + 1}`)}{isAnswered(q, answers[q.id]) ? '' : tx(' (javobsiz)', ' (без ответа)')} <ChevronRight size={16} aria-hidden="true" style={{ marginLeft: 'auto' }} />
                </button>
              </li>
            ) : null))}
          </ul>
        )}
      </Modal>

      <Modal
        open={showErrorReport}
        onClose={() => setShowErrorReport(false)}
        title={tx('Xato haqida xabar berish', 'Сообщить об ошибке')}
        labelClose={tx('Yopish', 'Закрыть')}
        width="460px"
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowErrorReport(false)}>{tx('Bekor qilish', 'Отмена')}</button>
            <button type="button" className="btn btn--primary" onClick={submitErrorReport} disabled={isSubmittingReport || !reportMessage.trim()}>
              {isSubmittingReport ? tx('Yuborilmoqda…', 'Отправляем…') : tx('Yuborish', 'Отправить')}
            </button>
          </>
        )}
      >
        <div className="field">
          <label className="label" htmlFor="err-report">{currentQ ? tx(`${currentIndex + 1}-savol: nima noto‘g‘ri?`, `Вопрос ${currentIndex + 1}: что не так?`) : tx('Nima noto‘g‘ri?', 'Что не так?')}</label>
          <textarea id="err-report" className="textarea" value={reportMessage} onChange={(e) => setReportMessage(e.target.value)} />
          <p className="help">{tx('Xabar administratorga savol raqami bilan boradi.', 'Сообщение уйдёт администратору с номером вопроса.')}</p>
        </div>
      </Modal>

      <Modal
        open={showExitConfirm}
        onClose={() => setShowExitConfirm(false)}
        title={tx('Imtihondan chiqasizmi?', 'Выйти из экзамена?')}
        labelClose={tx('Yopish', 'Закрыть')}
        width="480px"
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowExitConfirm(false)}>{tx('Imtihonga qaytish', 'Вернуться к экзамену')}</button>
            {isTimedByServer && <button type="button" className="btn" onClick={handleLeave} data-testid="leave-later">{tx('Keyinroq davom ettirish', 'Продолжить позже')}</button>}
            <button type="button" className="btn btn--danger" onClick={handleAbandon} data-testid="abandon">{tx('Urinishni bekor qilish', 'Отменить попытку')}</button>
          </>
        )}
      >
        <div className="stack stack-sm">
          {isTimedByServer && (
            <p>
              <strong>{tx('Keyinroq davom ettirish:', 'Продолжить позже:')}</strong>{' '}
              {tx('javoblaringiz saqlangan. Shu testni qayta ochsangiz, qolgan joyingizdan davom etasiz. Vaqt to‘xtamaydi; muddat tugasa, saqlangan javoblar avtomatik baholanadi.', 'ответы сохранены. Откройте этот тест снова и продолжите с того же места. Время не останавливается; когда оно выйдет, сохранённые ответы будут оценены автоматически.')}
            </p>
          )}
          <p className="t-muted"><strong>{tx('Urinishni bekor qilish:', 'Отменить попытку:')}</strong> {tx('bu urinish natijasiz yakunlanadi.', 'попытка завершится без результата.')}</p>
        </div>
      </Modal>

      <Modal
        open={showReviewModal}
        onClose={() => setShowReviewModal(false)}
        title={tx('Topshirishdan oldin tekshiring', 'Проверьте перед сдачей')}
        labelClose={tx('Yopish', 'Закрыть')}
        width="640px"
        dismissible={!submitting}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowReviewModal(false)} disabled={submitting}>{tx('Davom etish', 'Продолжить')}</button>
            <button type="button" onClick={() => handleSubmit()} disabled={submitting} className="btn btn--primary btn-submit-exam" data-testid="confirm-submit">
              {submitting ? tx('Yuborilmoqda…', 'Отправляем…') : tx('Topshirish', 'Сдать')}
            </button>
          </>
        )}
      >
        <div className="stack">
          {examNotice?.tone === 'error' && <div className="notice notice--error" role="alert"><p>{examNotice.text}</p></div>}
          <dl className="stats">
            <div className="stat"><dt className="stat__label">{tx('Javob berilgan', 'С ответом')}</dt><dd className="stat__value fig">{counts.answered}</dd></div>
            <div className="stat"><dt className="stat__label">{tx('Bo‘sh', 'Без ответа')}</dt><dd className="stat__value fig" data-testid="unanswered-count">{counts.unanswered}</dd></div>
            <div className="stat"><dt className="stat__label">{tx('Belgilangan', 'Отмечено')}</dt><dd className="stat__value fig">{counts.flagged}</dd></div>
            {timeLeft !== null && <div className="stat"><dt className="stat__label">{tx('Qolgan vaqt', 'Осталось')}</dt><dd className="stat__value fig">{formatClock(timeLeft)}</dd></div>}
          </dl>
          {counts.unanswered > 0 && <p>{tx('Bo‘sh yoki belgilangan savolni ochish uchun raqamini bosing.', 'Нажмите номер, чтобы открыть пропущенный или отмеченный вопрос.')}</p>}
          {legend}
          {answerGrid((i) => { goTo(i); setShowReviewModal(false); }, false)}
          <p className="help">{tx('Topshirgandan keyin javoblarni o‘zgartirib bo‘lmaydi. Natija serverda hisoblanadi.', 'После сдачи ответы изменить нельзя. Результат считается на сервере.')}</p>
        </div>
      </Modal>
    </div>
  );
}
