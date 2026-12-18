import React, { useState, useEffect } from 'react';
import {
  Bookmark, LogOut, ChevronLeft, ChevronRight, Pause, Play, Flag, Clock, AlertCircle, Grid3x3
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import HighlightableText from '../../components/exam/HighlightableText';
import MathText from '../../components/MathText';
import Modal from '../../components/ui/Modal';
import { LoadingState } from '../../components/ui/States';
import './Exam.css';

// A stable, per-exam key so progress/result caching never collides between different
// tests/practice sets, and survives exactly as long as it should (see clearExamCache).
function getExamKey(testId, customConfig) {
  if (customConfig?.isALevel) {
    return `alevel:${(customConfig.papers || []).map(p => p.id).join(',')}`;
  }
  if (customConfig) {
    return `custom:${(customConfig.questionIds || []).join(',') || 'random'}`;
  }
  return `test:${testId}`;
}

const PROGRESS_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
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
  } catch (e) {
    localStorage.removeItem(key);
    return null;
  }
}

function writeCached(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...value, savedAt: Date.now() }));
  } catch (e) {
    // localStorage can throw (quota, private-browsing) - progress caching is a nice-to-have,
    // never let it break the actual exam flow.
  }
}

function clearExamCache(examKey) {
  localStorage.removeItem(progressKey(examKey));
  localStorage.removeItem(resultKey(examKey));
}

export default function ExamLayout({ user, testId, customConfig, onExamComplete, onExit }) {
  const [questions, setQuestions] = useState([]);
  const [testInfo, setTestInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionId, setSessionId] = useState(null);
  const [retryCount, setRetryCount] = useState(0);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({}); // { questionId: selectedOptionIndex }
  const [bookmarks, setBookmarks] = useState(new Set()); // Set of questionIds

  const [timeLeft, setTimeLeft] = useState(180 * 60); // Default 180 mins
  const [isPaused, setIsPaused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // examResult is no longer internal state — the result is handed off to App via
  // onExamComplete(), which navigates to /exam/results and persists it to sessionStorage.

  // Modals state
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [examNotice, setExamNotice] = useState(null); // { tone: 'error' | 'success' | 'warning', text }
  const [showReviewModal, setShowReviewModal] = useState(false);
  
  const [showErrorReport, setShowErrorReport] = useState(false);
  const [reportMessage, setReportMessage] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  // Pause limits state
  const [pauseCount, setPauseCount] = useState(0);
  const [pauseTimeLeft, setPauseTimeLeft] = useState(5 * 60); // 5 minutes max

  // A-Level Specific State
  // Each paper is submitted to the server (and graded there) as soon as it is finished, so
  // a refresh during the break resumes at the next paper with earlier results kept.
  const [savedALevel] = useState(() => (customConfig?.isALevel ? readCached(progressKey(getExamKey(testId, customConfig))) : null));
  const [currentPaperIndex, setCurrentPaperIndex] = useState(() => savedALevel?.alevelPaperIndex || 0);
  const [isALevelBreak, setIsALevelBreak] = useState(false);
  const [allALevelAnswers, setAllALevelAnswers] = useState({});
  const [allALevelQuestions, setAllALevelQuestions] = useState([]);
  const [allALevelResults, setAllALevelResults] = useState(() => savedALevel?.allALevelResults || []);
  const [isAiGrading, setIsAiGrading] = useState(false);

  // Essay Specific State
  // Essay logic handled dynamically via question_type === 'essay'

  // Fetch test and questions
  useEffect(() => {
    let ignore = false;
    const examKey = getExamKey(testId, customConfig);

    async function loadData() {
      try {
        if (ignore) return;
        setLoading(true);

        // 1. If this exam was already completed (and the user is on /exam after a refresh),
        // hand the cached result off to App so it navigates to /exam/results.
        const cachedResult = readCached(resultKey(examKey));
        if (cachedResult) {
          if (ignore) return;
          setLoading(false);
          onExamComplete(cachedResult.examResult);
          return;
        }

        const cachedProgress = readCached(progressKey(examKey));

        if (customConfig && customConfig.isALevel) {
          const currentPaper = customConfig.papers[currentPaperIndex];
          if (ignore) return;
          setTestInfo(currentPaper);
          setTimeLeft(currentPaper.duration_minutes * 60);

          const tokenResult = await supabase.auth.getSession();
          const jwt = tokenResult.data.session?.access_token;

          const startRes = await fetch('/api/start-exam', {
             method: 'POST',
             headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${jwt}` },
             body: JSON.stringify({ testId: currentPaper.id })
          });

          if (!startRes.ok) throw new Error('Failed to start A-Level session');
          const { sessionId: newSessionId } = await startRes.json();
          if (ignore) return;
          setSessionId(newSessionId);

          const qRes = await fetch('/api/get-exam-questions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${jwt}` },
            body: JSON.stringify({ sessionId: newSessionId })
          });
          if (qRes.ok) {
            const { questions: qData } = await qRes.json();
            if (ignore) return;
            if (qData) setQuestions(qData);
          }

          if (cachedProgress && cachedProgress.sessionId === newSessionId) {
            setAnswers(cachedProgress.answers || {});
            setCurrentIndex(cachedProgress.currentIndex || 0);
            if (cachedProgress.allALevelAnswers) setAllALevelAnswers(cachedProgress.allALevelAnswers);
            if (cachedProgress.allALevelQuestions) setAllALevelQuestions(cachedProgress.allALevelQuestions);
          }

        } else if (customConfig) {
          setTestInfo({ subject: customConfig.subject, duration_minutes: customConfig.duration_minutes });
          setTimeLeft(customConfig.duration_minutes * 60);

          const tokenResult = await supabase.auth.getSession();
          const jwt = tokenResult.data.session?.access_token;

          const startRes = await fetch('/api/start-practice', {
             method: 'POST',
             headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${jwt}` },
             body: JSON.stringify({ questionIds: customConfig.questionIds })
          });

          if (!startRes.ok) throw new Error('Failed to start custom session');
          const { sessionId: newSessionId } = await startRes.json();
          if (ignore) return;
          setSessionId(newSessionId);

          const { data: qData } = await supabase.rpc('get_practice_questions', { p_session_id: newSessionId });
          if (ignore) return;
          if (qData) setQuestions(qData);

          if (cachedProgress && cachedProgress.sessionId === newSessionId) {
            setAnswers(cachedProgress.answers || {});
            setCurrentIndex(cachedProgress.currentIndex || 0);
          }
        } else if (testId) {
          // Kick off the client-side test-metadata fetch, auth/session lookup, and
          // bookmarks fetch concurrently - none of them depend on each other, and the
          // old sequential version added a full extra round-trip's worth of latency to
          // every exam load for no reason.
          const [{ data: testData }, tokenResult, bookmarksResult] = await Promise.all([
            supabase.from('mock_tests').select('*').eq('id', testId).single(),
            supabase.auth.getSession(),
            user
              ? supabase.from('bookmarks').select('question_id').eq('user_id', user.id)
              : Promise.resolve({ data: null }),
          ]);

          if (ignore) return;

          if (testData) {
            setTestInfo(testData);
            setTimeLeft(testData.duration_minutes * 60);
          }
          if (bookmarksResult?.data) {
            setBookmarks(new Set(bookmarksResult.data.map(b => b.question_id)));
          }

          const jwt = tokenResult.data.session?.access_token;

          // Start exam securely, then fetch questions - these two are necessarily
          // sequential (the second needs the session id from the first).
          const startRes = await fetch('/api/start-exam', {
             method: 'POST',
             headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${jwt}` },
             body: JSON.stringify({ testId })
          });

          if (!startRes.ok) {
            const err = await startRes.json();
            throw new Error(err.error || 'Failed to start exam session');
          }

          const { sessionId: newSessionId } = await startRes.json();
          if (ignore) return;
          setSessionId(newSessionId);

          const qRes = await fetch('/api/get-exam-questions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${jwt}` },
            body: JSON.stringify({ sessionId: newSessionId })
          });

          if (!qRes.ok) {
             const qErr = await qRes.json();
             const errMsg = qErr.error || 'Failed to fetch questions';
             // If the session was expired/invalid, wipe the stale cache so a fresh
             // session will be created on the very next attempt instead of re-using
             // the same dead session id.
             if (errMsg.toLowerCase().includes('expired') || errMsg.toLowerCase().includes('invalid')) {
               clearExamCache(examKey);
             }
             throw new Error(errMsg);
          }

          const { questions: qData } = await qRes.json();
          if (ignore) return;
          if (qData) {
            setQuestions(qData);
          }

          // create_exam_session (called by /api/start-exam) resumes the same in-progress
          // session on a refresh rather than creating a new one - so if our cached progress
          // was saved against that SAME session, it's still valid and we restore it. If the
          // session id differs (e.g. the old one expired and a new attempt was created),
          // the stale progress is simply left uncached rather than applied.
          if (cachedProgress && cachedProgress.sessionId === newSessionId) {
            setAnswers(cachedProgress.answers || {});
            setCurrentIndex(cachedProgress.currentIndex || 0);
          }
        }
      } catch (error) {
        console.error("Error loading test", error);
        if (ignore) return;
        setTestInfo({ error: error.message });
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    if (testId || customConfig) loadData();
    return () => { ignore = true; };
  }, [testId, customConfig, user?.id, currentPaperIndex, retryCount]);

  // Live-save progress (answers + current position) as the user works, scoped to this
  // exam and session, so a refresh can restore exactly where they left off. Replaces the
  // old beforeunload-based snapshot, which built a fake "result" on every unload
  // (including a plain refresh mid-exam) and sent the user straight to a results screen
  // they hadn't earned yet.
  useEffect(() => {
    if (!sessionId || loading) return;
    const examKey = getExamKey(testId, customConfig);
    writeCached(progressKey(examKey), {
      sessionId,
      answers,
      currentIndex,
      allALevelAnswers: customConfig?.isALevel ? allALevelAnswers : undefined,
      allALevelQuestions: customConfig?.isALevel ? allALevelQuestions : undefined,
      alevelPaperIndex: customConfig?.isALevel ? currentPaperIndex : undefined,
      allALevelResults: customConfig?.isALevel ? allALevelResults : undefined,
    });
  }, [sessionId, answers, currentIndex, loading, testId, customConfig, allALevelAnswers, allALevelQuestions, currentPaperIndex, allALevelResults]);

  // Timer logic for Exam
  useEffect(() => {
    if (loading || isPaused || submitting || timeLeft <= 0) return;

    const timer = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          handleSubmit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [loading, isPaused, submitting, timeLeft]);

  // Timer logic for Pause limit
  useEffect(() => {
    if (!isPaused || submitting || pauseTimeLeft <= 0) return;

    const pauseTimer = setInterval(() => {
      setPauseTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(pauseTimer);
          setIsPaused(false);
          setExamNotice({ tone: 'warning', text: 'Pauza vaqti tugadi (5 daqiqa). Taymer yana ishlayapti.' });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(pauseTimer);
  }, [isPaused, submitting, pauseTimeLeft]);

  // Progress persistence is now handled by the live-save effect above (runs on every
  // answer/position change) rather than a beforeunload handler - see the comment there
  // for why the old approach caused a refresh mid-exam to jump to a fake results screen.

  const formatTime = (seconds) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handleSelectOption = (questionId, optionIndex) => {
    setAnswers(prev => ({
      ...prev,
      [questionId]: optionIndex
    }));
  };

  const toggleBookmark = async (questionId) => {
    const isBookmarked = bookmarks.has(questionId);

    // Optimistic UI update
    setBookmarks(prev => {
      const newSet = new Set(prev);
      if (isBookmarked) newSet.delete(questionId);
      else newSet.add(questionId);
      return newSet;
    });

    try {
      if (isBookmarked) {
        await supabase.from('bookmarks').delete().match({ user_id: user.id, question_id: questionId });
      } else {
        await supabase.from('bookmarks').insert([{ user_id: user.id, question_id: questionId }]);
      }
    } catch (err) {
      console.error("Failed to toggle bookmark", err);
      // Revert on error
      setBookmarks(prev => {
        const newSet = new Set(prev);
        if (isBookmarked) newSet.add(questionId);
        else newSet.delete(questionId);
        return newSet;
      });
    }
  };

  const handleSubmit = async () => {
    if (submitting || isAiGrading) return;

    if (customConfig && customConfig.isALevel) {
      // Submit THIS paper to the server, which grades it against the stored answer keys
      // (written answers are checked for mathematical equivalence there) and saves the
      // session and attempts. The browser never has the answer keys, so grading here
      // always produced 0 and nothing was saved (audit E1).
      setIsAiGrading(true);
      let paperData;
      try {
        const jwt = (await supabase.auth.getSession()).data.session?.access_token || '';
        const response = await fetch('/api/submit-exam', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${jwt}` },
          body: JSON.stringify({ sessionId, answers }),
        });
        paperData = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(paperData.error || 'Failed to submit paper');
      } catch (error) {
        console.error(error);
        setIsAiGrading(false);
        setExamNotice({ tone: 'error', text: 'Javoblarni yuborib bo‘lmadi: ' + error.message + '. Internetni tekshirib, qayta topshiring.' });
        return;
      }

      const newResults = [...allALevelResults, {
        paperId: customConfig.papers[currentPaperIndex]?.id,
        score: Number(paperData.score) || 0,
        maxScore: Number(paperData.maxScore) || 0,
        gradedQuestions: paperData.gradedQuestions || [],
        answers,
      }];
      const newAllAnswers = { ...allALevelAnswers, ...answers };
      const newAllQuestions = [...allALevelQuestions, ...questions];
      setAllALevelResults(newResults);
      setAllALevelAnswers(newAllAnswers);
      setAllALevelQuestions(newAllQuestions);
      const examKey = getExamKey(testId, customConfig);

      if (currentPaperIndex < customConfig.papers.length - 1) {
        // Remember progress so a refresh during the break continues with the next paper.
        writeCached(progressKey(examKey), {
          sessionId: null, answers: {}, currentIndex: 0,
          alevelPaperIndex: currentPaperIndex + 1, allALevelResults: newResults,
          allALevelAnswers: newAllAnswers, allALevelQuestions: newAllQuestions,
        });
        setIsAiGrading(false);
        setShowReviewModal(false); // otherwise the submit dialog stays open over the next paper
        setIsALevelBreak(true);
        return; // wait for user to continue
      }

      // Last paper: combine the server-graded results of every paper.
      const allGraded = newResults.flatMap(r => r.gradedQuestions);
      const mergedAnswers = Object.assign({}, ...newResults.map(r => r.answers));
      const earned = Number(newResults.reduce((sum, r) => sum + r.score, 0).toFixed(1));
      const max = Number(newResults.reduce((sum, r) => sum + r.maxScore, 0).toFixed(1));
      const resultObj = {
        subject: { name: `A-Level Mathematics (${customConfig.level}) - ${customConfig.combo}`, id: customConfig.papers[0].id, system: 'alevel' },
        questions: allGraded,
        answers: Object.fromEntries(
          Object.entries(mergedAnswers).map(([qid, ansVal]) => {
            const q = allGraded.find(item => item.id === qid);
            if (!q) return [qid, null];
            if (q.question_type === 'written') return [qid, ansVal];
            let opts = q.options;
            if (typeof opts === 'string') {
              try { opts = JSON.parse(opts); } catch (e) { opts = null; }
            }
            return [qid, opts ? opts[ansVal] : null];
          })
        ),
        correctCount: allGraded.filter(q => q.is_correct).length,
        earnedBall: earned,
        maxBall: max,
        testScore: earned,
        timeSpent: null
      };
      setShowReviewModal(false);
      writeCached(resultKey(examKey), { examResult: resultObj });
      localStorage.removeItem(progressKey(examKey));
      setIsAiGrading(false);
      // Hand the result off to App, which will persist it and navigate to /exam/results
      onExamComplete(resultObj);
      return;
    }

    // Normal non-ALevel submit
    setSubmitting(true);
    let score = 0;
    let maxScore = 0;
    let correctAnswersCount = 0;
    questions.forEach((q, idx) => {
      let questionPoints = q.points || 1;
      if (testInfo?.exam_system === 'dtm') {
        if (idx < 30) questionPoints = 1.1;
        else if (idx < 60) questionPoints = 3.1;
        else questionPoints = 2.1;
      }
      if (q.question_type !== 'essay') {
        maxScore += questionPoints;
      }

      if (q.question_type === 'written') {
        const userAns = (answers[q.id] || '').toString().trim().toLowerCase();
        const correctAnsStr = (q.correct_answer_text || '').toString().trim().toLowerCase();
        const correctAnswers = correctAnsStr.split(',').map(a => a.trim()).filter(a => a !== '');
        if (correctAnswers.includes(userAns) && userAns !== '') {
          score += questionPoints;
          correctAnswersCount++;
        }
      } else if (q.question_type !== 'essay') {
        if (String(answers[q.id]) === String(q.correct_option_index)) {
          score += questionPoints;
          correctAnswersCount++;
        }
      }
    });

    let finalTestScore = score;
    let finalMaxScore = maxScore;
    
    if (testInfo?.exam_system === 'milliy_sertifikat' && maxScore > 0) {
      finalTestScore = Number(((score / maxScore) * 75).toFixed(1));
      finalMaxScore = 75;
    }

    let essayScore = null;
    let essayFeedbackData = null;

    const essayQuestion = questions.find(q => q.question_type === 'essay');
    const essayAnswerText = essayQuestion ? (answers[essayQuestion.id] || '') : '';
    const shouldGradeEssay = essayQuestion && essayAnswerText.trim().length > 30;

    if (shouldGradeEssay) setIsAiGrading(true);

    try {
      const timeSpentSecs = (testInfo ? testInfo.duration_minutes * 60 : 180 * 60) - timeLeft;

      // Essay grading (AI call, can take several seconds) and submitting answers for
      // authoritative server-side scoring are independent of each other - they used to be
      // awaited one after another, which is a large part of why results felt slow to load
      // whenever an exam included an essay question. Running them concurrently cuts that
      // wait roughly in half.
      const essayGradingPromise = shouldGradeEssay
        ? (async () => {
            try {
              const apiUrl = import.meta.env.VITE_API_URL || (window.location.hostname === 'localhost' ? 'http://localhost:3001' : '');
              const response = await fetch(`${apiUrl}/api/grade-essay`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': 'Bearer ' + ((await supabase.auth.getSession()).data.session?.access_token || '')
                },
                body: JSON.stringify({
                  // The server grades an exam essay once per session (free or paid) and
                  // takes the topic/rubric from the exam itself.
                  sessionId,
                  topic: essayQuestion.text || 'Mavzu kiritilmagan',
                  essay: essayAnswerText,
                  lang: 'uz',
                  essayType: testInfo?.exam_system === 'ielts' ? 'ielts_task2' : 'onatili'
                })
              });
              const data = await response.json();
              essayFeedbackData = data;
              if (data.score) {
                const match = String(data.score).match(/([0-9]+[\.,]?[0-9]*)/);
                if (match) essayScore = parseFloat(match[0].replace(',', '.'));
              }
            } catch (err) {
              console.error("Essay grading error:", err);
            } finally {
              setIsAiGrading(false);
            }
          })()
        : Promise.resolve();

      let serverQuestions = null;
      let serverCorrectCount = correctAnswersCount;
      let serverScore = finalTestScore;

      const submitPromise = sessionId
        ? (async () => {
            const tokenResult = await supabase.auth.getSession();
            const jwt = tokenResult.data.session?.access_token;

            const response = await fetch('/api/submit-exam', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${jwt}`
              },
              body: JSON.stringify({
                sessionId: sessionId,
                answers: answers,
                timeSpentSecs: timeSpentSecs
              })
            });

            if (!response.ok) {
              const errData = await response.json();
              throw new Error(errData.error || 'Failed to submit exam');
            }

            const data = await response.json();
            serverScore = data.score; // Authoritative score for non-essay questions
            if (data.gradedQuestions) {
              serverQuestions = data.gradedQuestions;
              serverCorrectCount = data.gradedQuestions.filter(q => q.is_correct).length;
            }
          })()
        : Promise.resolve();

      await Promise.all([essayGradingPromise, submitPromise]);

      // Blend the essay score (if any) into the authoritative server score, instead of
      // silently discarding it - the server intentionally doesn't grade essay questions
      // itself (that's this AI call's job), so it has to be combined client-side.
      let finalCalculatedScore = Number(serverScore.toFixed ? serverScore.toFixed(1) : serverScore);
      
      if (testInfo?.exam_system === 'milliy_sertifikat' && maxScore > 0 && sessionId) {
        finalCalculatedScore = Number(((serverScore / maxScore) * 75).toFixed(1));
        finalTestScore = finalCalculatedScore;
      }

      // The essay is reported separately on its own scale (Ona tili: out of 24, IELTS: band).
      // It is NOT averaged into the test score: the official weighting is not documented, and
      // averaging a 75-point value with a 24-point one produced a meaningless number.
      const essayScoreVal = essayScore !== null ? essayScore : null;

      setShowReviewModal(false);

      const resultQuestions = serverQuestions || questions.map((q, i) => {
        let pts = q.points || 1;
        if (testInfo?.exam_system === 'dtm') {
          if (i < 30) pts = 1.1;
          else if (i < 60) pts = 3.1;
          else pts = 2.1;
        }
        return {
          ...q,
          points: pts,
          correct: q.question_type === 'written' ? q.correct_answer_text : (q.options ? q.options[q.correct_option_index] : '')
        };
      });

      const resultObj = {
        subject: { name: testInfo?.subject || 'Test', id: testId, system: testInfo?.exam_system || 'dtm' },
        questions: resultQuestions,
        answers: Object.fromEntries(
          Object.entries(answers).map(([qid, ansVal]) => {
            const q = resultQuestions.find(item => item.id === qid);
            if (!q) return [qid, null];
            if (q.question_type === 'written') return [qid, ansVal];

            let opts = q.options;
            if (typeof opts === 'string') {
              try { opts = JSON.parse(opts); } catch(e) {}
            }
            return [qid, opts ? opts[ansVal] : null];
          })
        ),
        correctCount: serverQuestions ? serverCorrectCount : correctAnswersCount,
        earnedBall: finalCalculatedScore,
        maxBall: Number(finalMaxScore.toFixed(1)),
        timeSpent: formatTime(timeSpentSecs),
        testScore: Number(finalTestScore.toFixed(1)),
        essayScore: essayScoreVal,
        essayMax: essayScoreVal === null ? null : (testInfo?.exam_system === 'ielts' ? 9 : 24),
        essayFeedback: essayFeedbackData
      };

      // Persist result cache (for 6h) in case of immediate refresh before /exam/results renders,
      // then hand off to App which navigates to /exam/results with sessionStorage persistence.
      const examKey = getExamKey(testId, customConfig);
      writeCached(resultKey(examKey), { examResult: resultObj });
      localStorage.removeItem(progressKey(examKey));
      onExamComplete(resultObj);
    } catch (error) {
      console.error(error);
      setExamNotice({ tone: 'error', text: 'Javoblarni yuborib bo‘lmadi: ' + error.message + '. Javoblar saqlanib turibdi, qayta topshiring.' });
      setSubmitting(false);
    }
  };

  const submitErrorReport = async () => {
    if (!reportMessage.trim()) return;
    setIsSubmittingReport(true);
    try {
      const q = questions[currentIndex];
      const { error } = await supabase.from('error_reports').insert([{
        test_id: testId || testInfo?.id || null,
        question_id: q ? q.id : null,
        user_id: user?.id,
        message: reportMessage.trim()
      }]);
      if (error) throw error;
      setExamNotice({ tone: 'success', text: 'Xabaringiz yuborildi. Rahmat!' });
      setShowErrorReport(false);
      setReportMessage('');
    } catch (err) {
      console.error(err);
      setExamNotice({ tone: 'error', text: 'Xabarni yuborib bo‘lmadi: ' + err.message });
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const jumpToQuestion = (index) => {
    setCurrentIndex(index);
    setShowBookmarks(false);
  };

  const handleExit = () => {
    clearExamCache(getExamKey(testId, customConfig));
    onExit();
  };

  if (loading) {
    return <div className="exam-state"><LoadingState label="Savollar yuklanmoqda…" /></div>;
  }

  if (isAiGrading) {
    return (
      <div className="exam-state">
        <div className="state state--center" role="status" aria-live="polite">
          <span className="spinner spinner--lg" aria-hidden="true" />
          <p className="state__title">Javoblar tekshirilmoqda</p>
          <p className="state__body">Esse sun’iy intellekt tomonidan baholanmoqda. Bu bir necha soniya oladi.</p>
        </div>
      </div>
    );
  }

  if (isALevelBreak) {
    return (
      <div className="exam-state">
        <div className="state state--center">
          <h1 className="t-page">Tanaffus vaqti</h1>
          <p className="state__body">
            {customConfig?.papers[currentPaperIndex]?.title} qismi yakunlandi. Tayyor bo‘lganingizda keyingi qismni boshlang.
          </p>
          <button
            type="button"
            className="btn btn--primary btn--lg"
            onClick={() => {
              setAnswers({}); // clear local answers for next paper
              setCurrentIndex(0);
              setIsALevelBreak(false);
              setCurrentPaperIndex(prev => prev + 1);
            }}
          >
            Keyingi qismga o'tish
          </button>
        </div>
      </div>
    );
  }

  const currentQ = questions[currentIndex];
  if (questions.length === 0 && !loading) {
    const isSessionError = testInfo?.error &&
      (testInfo.error.toLowerCase().includes('expired') || testInfo.error.toLowerCase().includes('invalid'));
    return (
      <div className="exam-state">
        <div className="state state--center">
          <p className="state__title">{isSessionError ? 'Sessiya muddati tugagan' : 'Savollar topilmadi'}</p>
          <p className="state__body">
            {isSessionError
              ? 'Imtihon sessiyasi muddati tugagan. Yangi sessiya boshlash uchun qayta urinib ko‘ring.'
              : testInfo?.error
                ? `Xato: ${testInfo.error}`
                : 'Bu test uchun hali savollar kiritilmagan yoki yuklashda xatolik bo‘ldi.'}
          </p>
          <div className="cluster" style={{ justifyContent: 'center' }}>
            {isSessionError && (
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => {
                  const examKey = getExamKey(testId, customConfig);
                  clearExamCache(examKey);
                  setTestInfo(null);
                  setQuestions([]);
                  setLoading(true);
                  setRetryCount(c => c + 1);
                }}
              >
                Qayta urinish
              </button>
            )}
            <button type="button" onClick={handleExit} className="btn">Orqaga qaytish</button>
          </div>
        </div>
      </div>
    );
  }

  const answeredCount = Object.keys(answers).length;
  const unansweredCount = questions.length - answeredCount;
  const progressPercent = Math.round((answeredCount / questions.length) * 100);
  const timerPercent = testInfo ? ((timeLeft / (testInfo.duration_minutes * 60)) * 100) : 100;
  const lowTime = timeLeft <= 5 * 60;
  const pauseBlocked = !isPaused && (pauseCount >= 2 || pauseTimeLeft <= 0);

  const dtmSection = () => {
    const mains = (testInfo.subject || '').split('|');
    const main1 = mains[0] || '1-asosiy fan';
    const main2 = mains[1] || '2-asosiy fan';
    if (currentIndex < 10) return 'Majburiy: ona tili';
    if (currentIndex < 20) return 'Majburiy: matematika';
    if (currentIndex < 30) return 'Majburiy: O‘zbekiston tarixi';
    if (currentIndex < 60) return `Asosiy fan: ${main1}`;
    if (currentIndex < 90) return `Asosiy fan: ${main2}`;
    return 'DTM testi';
  };

  const parseAB = (qid) => {
    let cVal = { a: '', b: '' };
    try { if (answers[qid]) cVal = JSON.parse(answers[qid]); } catch { /* keep empty */ }
    return cVal;
  };

  const answerGrid = (onPick, showCurrent) => (
    <div className="qgrid" role="list">
      {questions.map((q, i) => {
        const isCurrent = showCurrent && i === currentIndex;
        const isAnswered = answers[q.id] !== undefined;
        const isBookmarked = bookmarks.has(q.id);
        const state = isAnswered ? 'javob berilgan' : 'javob berilmagan';
        return (
          <button
            key={q.id}
            type="button"
            role="listitem"
            className="qgrid__cell fig"
            data-answered={isAnswered || undefined}
            data-flag={isBookmarked || undefined}
            aria-current={isCurrent ? 'step' : undefined}
            aria-label={`${i + 1}-savol, ${state}${isBookmarked ? ', belgilangan' : ''}`}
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
      <li><span className="qlegend__key" data-answered="true" aria-hidden="true" /> Javob berilgan</li>
      <li><span className="qlegend__key" aria-hidden="true" /> Javob berilmagan</li>
      <li><span className="qlegend__key" data-flag="true" aria-hidden="true" /> Belgilangan</li>
    </ul>
  );

  return (
    <div className="exam">
      <header className="exam__bar">
        <div className="exam__id">
          <img className="wordmark__mark" src="/logo-189-ink.png" alt="" width="213" height="120" />
          <div className="exam__title">
            <span className="t-strong truncate">{testInfo?.title || testInfo?.subject || 'Imtihon'}</span>
            {testInfo?.exam_system === 'dtm' && !testInfo?.pdf_url && <span className="t-xs t-muted">{dtmSection()}</span>}
          </div>
        </div>

        <div className="exam__timer" data-low={lowTime || undefined} role="timer" aria-label={`Qolgan vaqt ${formatTime(timeLeft)}`}>
          <Clock size={16} aria-hidden="true" />
          <span className="fig exam__time">{formatTime(timeLeft)}</span>
          <button
            type="button"
            className="btn btn--icon btn--ghost btn--sm"
            onClick={() => {
              if (pauseBlocked) return;
              if (!isPaused) setPauseCount(prev => prev + 1);
              setIsPaused(!isPaused);
            }}
            disabled={pauseBlocked}
            aria-pressed={isPaused}
            aria-label={isPaused ? 'Davom ettirish' : `Pauza (qolgan: ${Math.max(0, 2 - pauseCount)} marta, ${Math.floor(pauseTimeLeft / 60)} daqiqa)`}
            title={pauseBlocked ? 'Pauza limiti tugagan (2 marta, 5 daqiqa)' : undefined}
          >
            {isPaused ? <Play size={16} /> : <Pause size={16} />}
          </button>
          <span className="meter exam__meter" aria-hidden="true"><span style={{ '--v': Math.max(0, Math.min(1, timerPercent / 100)) }} /></span>
        </div>

        <div className="exam__tools">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowBookmarks(true)}>
            <Bookmark size={16} aria-hidden="true" /> <span className="exam__tool-label">Belgilanganlar</span>{bookmarks.size > 0 && <span className="fig"> {bookmarks.size}</span>}
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowErrorReport(true)}>
            <AlertCircle size={16} aria-hidden="true" /> <span className="exam__tool-label">Xato haqida</span>
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowExitConfirm(true)}>
            <LogOut size={16} aria-hidden="true" /> <span className="exam__tool-label">Chiqish</span>
          </button>
        </div>
      </header>

      {examNotice && (
        <div className={`notice notice--${examNotice.tone} exam__paused`} role={examNotice.tone === 'error' ? 'alert' : 'status'}>
          <p>{examNotice.text}</p>
          <button type="button" className="btn btn--ghost btn--sm" style={{ marginLeft: 'auto' }} onClick={() => setExamNotice(null)}>Yopish</button>
        </div>
      )}

      {isPaused && (
        <div className="notice notice--warning exam__paused" role="status">
          <Pause size={16} aria-hidden="true" />
          <p>Pauza. Taymer to‘xtagan. Pauza vaqti qoldi: <span className="fig">{formatTime(pauseTimeLeft)}</span></p>
        </div>
      )}

      {testInfo?.pdf_url ? (
        <div className="exam__pdf">
          <div className="exam__paper">
            <iframe src={testInfo.pdf_url} title="Imtihon varaqasi" />
          </div>
          <section className="exam__sheet" aria-label="Javoblar varaqasi">
            <h2 className="t-title t-strong">Javoblar varaqasi</h2>
            <ol className="list-plain stack">
              {questions.map((q, idx) => (
                <li key={q.id} className="exam__sheet-row">
                  <div className="t-strong">
                    {q.text && q.text.replace(/<[^>]+>/g, '').trim() !== '' ? <MathText>{q.text}</MathText> : `Savol ${idx + 1}`}
                  </div>
                  {q.question_type === 'multipart_ab' ? (
                    <div className="stack stack-sm exam-written-answer">
                      {['a', 'b'].map(part => {
                        const cVal = parseAB(q.id);
                        return (
                          <label key={part} className="exam__ab">
                            <span className="fig">{part})</span>
                            <input
                              className="input"
                              type="text"
                              value={cVal[part] || ''}
                              aria-label={`${idx + 1}-savol, ${part} qism javobi`}
                              onChange={e => {
                                const nVal = { ...cVal, [part]: e.target.value };
                                setAnswers(prev => ({ ...prev, [q.id]: JSON.stringify(nVal) }));
                              }}
                            />
                          </label>
                        );
                      })}
                    </div>
                  ) : q.question_type === 'written' ? (
                    <div className="exam-written-answer">
                      <textarea
                        className="textarea"
                        aria-label={`${idx + 1}-savol javobi`}
                        value={answers[q.id] || ''}
                        onChange={(e) => setAnswers(prev => ({ ...prev, [q.id]: e.target.value }))}
                      />
                    </div>
                  ) : (
                    <div className="groove" role="group" aria-label={`${idx + 1}-savol variantlari`}>
                      {q.options && Array.isArray(q.options) && q.options.map((opt, oIdx) => (
                        <button key={oIdx} type="button" aria-pressed={answers[q.id] === oIdx} onClick={() => handleSelectOption(q.id, oIdx)}>
                          {String.fromCharCode(65 + oIdx)}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ol>
            <button type="button" className="btn btn--primary btn--lg btn--block btn-submit-exam" onClick={() => setShowReviewModal(true)} disabled={submitting}>
              <Flag size={16} aria-hidden="true" /> Imtihonni yakunlash
            </button>
          </section>
        </div>
      ) : (
        <div className="exam__body">
          <main className="exam__main">
            <div className="exam__progress">
              <span className="t-small"><span className="fig t-strong">{currentIndex + 1}</span> <span className="t-muted">/ {questions.length}</span></span>
              <span className="meter" aria-hidden="true"><span style={{ '--v': progressPercent / 100 }} /></span>
              <span className="t-xs t-muted"><span className="fig">{answeredCount}</span> javob berilgan</span>
            </div>

            {currentQ && (
              <article className="exam__q" aria-labelledby={`q-${currentQ.id}`}>
                <div className="exam__q-head">
                  <h1 id={`q-${currentQ.id}`} className="t-small t-muted">
                    {currentQ.question_type === 'essay' ? 'Esse' : `${currentIndex + 1}-savol`}
                    {currentQ.question_type === 'written' && ', yozma javob'}
                    {currentQ.question_type === 'multipart_ab' && ', a va b qismlar'}
                  </h1>
                  {currentQ.question_type !== 'essay' && (
                    <button type="button" className="btn btn--ghost btn--sm" aria-pressed={bookmarks.has(currentQ.id)} onClick={() => toggleBookmark(currentQ.id)}>
                      <Bookmark size={16} fill={bookmarks.has(currentQ.id) ? 'currentColor' : 'none'} aria-hidden="true" />
                      {bookmarks.has(currentQ.id) ? 'Belgilangan' : 'Belgilash'}
                    </button>
                  )}
                </div>

                {currentQ.question_type === 'essay' ? (
                  <div className="stack stack-sm">
                    <p className="exam__q-text t-strong">Mavzu: {currentQ.text}</p>
                    <p className="t-small t-muted">Fikringizni erkin bayon qiling. Topshirganingizdan keyin esse AI tomonidan taxminiy baholanadi. Bu baho test ballidan alohida ko‘rsatiladi.</p>
                  </div>
                ) : (
                  <HighlightableText text={currentQ.text} id={currentQ.id} className="exam__q-text exam-q-text" />
                )}

                {currentQ.image_url && <img src={currentQ.image_url} alt={`${currentIndex + 1}-savol rasmi`} className="exam__q-img" />}

                {currentQ.question_type === 'essay' ? (
                  <div className="exam-written-answer field">
                    <label className="visually-hidden" htmlFor={`a-${currentQ.id}`}>Esse matni</label>
                    <textarea id={`a-${currentQ.id}`} className="textarea exam__essay" value={answers[currentQ.id] || ''} onChange={(e) => setAnswers(prev => ({ ...prev, [currentQ.id]: e.target.value }))} />
                    <p className="help fig">{(answers[currentQ.id] || '').trim().split(/\s+/).filter(Boolean).length} so‘z</p>
                  </div>
                ) : currentQ.question_type === 'multipart_ab' ? (
                  <div className="exam-written-answer stack">
                    {['a', 'b'].map(part => {
                      const cVal = parseAB(currentQ.id);
                      return (
                        <label key={part} className="exam__ab">
                          <span className="fig t-strong">{part})</span>
                          <input
                            className="input"
                            type="text"
                            aria-label={`${part} qism javobi`}
                            value={cVal[part] || ''}
                            onChange={e => {
                              const nVal = { ...cVal, [part]: e.target.value };
                              setAnswers(prev => ({ ...prev, [currentQ.id]: JSON.stringify(nVal) }));
                            }}
                          />
                        </label>
                      );
                    })}
                  </div>
                ) : currentQ.question_type === 'written' ? (
                  <div className="exam-written-answer">
                    <label className="visually-hidden" htmlFor={`a-${currentQ.id}`}>Javobingiz</label>
                    <textarea id={`a-${currentQ.id}`} className="textarea" value={answers[currentQ.id] || ''} onChange={(e) => setAnswers(prev => ({ ...prev, [currentQ.id]: e.target.value }))} />
                  </div>
                ) : (
                  <div className="exam__options" role="radiogroup" aria-labelledby={`q-${currentQ.id}`}>
                    {currentQ.options && Array.isArray(currentQ.options) && currentQ.options.map((opt, idx) => {
                      const isSelected = answers[currentQ.id] === idx;
                      return (
                        <button
                          key={idx}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          className="option exam-option"
                          onClick={() => handleSelectOption(currentQ.id, idx)}
                        >
                          <span className="option__key" aria-hidden="true">{String.fromCharCode(65 + idx)}</span>
                          <span className="option__text"><MathText>{opt}</MathText></span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </article>
            )}

            <div className="exam__controls">
              <button type="button" className="btn" disabled={currentIndex === 0} onClick={() => setCurrentIndex(prev => prev - 1)}>
                <ChevronLeft size={16} aria-hidden="true" /> Oldingi
              </button>
              <button type="button" className="btn btn--primary" disabled={currentIndex === questions.length - 1} onClick={() => setCurrentIndex(prev => prev + 1)}>
                Keyingi <ChevronRight size={16} aria-hidden="true" />
              </button>
              <button type="button" className="btn exam__grid-toggle" aria-expanded={showGrid} onClick={() => setShowGrid(v => !v)}>
                <Grid3x3 size={16} aria-hidden="true" /> Savollar
              </button>
            </div>
          </main>

          {showGrid && <div className="exam__scrim" onClick={() => setShowGrid(false)} aria-hidden="true" />}
          <aside className="exam__side" data-open={showGrid || undefined} aria-label="Savollar jadvali">
            <div className="exam__side-head">
              <h2 className="t-small t-strong">Savollar</h2>
              <span className="t-xs t-muted"><span className="fig">{progressPercent}%</span> bajarildi</span>
              <button type="button" className="btn btn--ghost btn--sm exam__side-close" onClick={() => setShowGrid(false)}>Yopish</button>
            </div>
            {answerGrid((i) => { setCurrentIndex(i); setShowGrid(false); }, true)}
            {legend}
            <button type="button" className="btn btn--primary btn--block btn-submit-exam" onClick={() => setShowReviewModal(true)} disabled={submitting}>
              <Flag size={16} aria-hidden="true" /> Imtihonni yakunlash
            </button>
            <p className="help">Sahifani yopsangiz, javoblar shu qurilmada 6 soat saqlanadi.</p>
          </aside>
        </div>
      )}

      <Modal open={showBookmarks} onClose={() => setShowBookmarks(false)} title={`Belgilangan savollar (${bookmarks.size})`} width="420px">
        {bookmarks.size === 0 ? (
          <p className="t-muted">Belgilangan savol yo‘q. Savol yonidagi “Belgilash”ni bosing.</p>
        ) : (
          <ul className="list-plain stack stack-sm">
            {Array.from(bookmarks).map(qid => {
              const qIndex = questions.findIndex(q => q.id === qid);
              if (qIndex === -1) return null;
              return (
                <li key={qid}>
                  <button type="button" className="menu__item" onClick={() => jumpToQuestion(qIndex)}>
                    {qIndex + 1}-savol <ChevronRight size={16} aria-hidden="true" style={{ marginLeft: 'auto' }} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Modal>

      <Modal
        open={showErrorReport}
        onClose={() => setShowErrorReport(false)}
        title="Xato haqida xabar berish"
        width="460px"
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowErrorReport(false)}>Bekor qilish</button>
            <button type="button" className="btn btn--primary" onClick={submitErrorReport} disabled={isSubmittingReport || !reportMessage.trim()}>
              {isSubmittingReport ? 'Yuborilmoqda…' : 'Yuborish'}
            </button>
          </>
        )}
      >
        <div className="field">
          <label className="label" htmlFor="err-report">{questions[currentIndex] ? `${currentIndex + 1}-savol: nima noto‘g‘ri?` : 'Nima noto‘g‘ri?'}</label>
          <textarea id="err-report" className="textarea" value={reportMessage} onChange={e => setReportMessage(e.target.value)} />
          <p className="help">Xabar administratorga savol raqami bilan boradi.</p>
        </div>
      </Modal>

      <Modal
        open={showExitConfirm}
        onClose={() => setShowExitConfirm(false)}
        title="Imtihondan chiqasizmi?"
        width="440px"
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowExitConfirm(false)}>Davom etish</button>
            <button type="button" className="btn btn--danger" onClick={handleExit}>Chiqish</button>
          </>
        )}
      >
        <p className="t-muted">Chiqsangiz, bu urinishdagi javoblar o‘chiriladi va natija saqlanmaydi.</p>
      </Modal>

      <Modal
        open={showReviewModal}
        onClose={() => setShowReviewModal(false)}
        title="Topshirishdan oldin tekshiring"
        width="640px"
        dismissible={!submitting}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setShowReviewModal(false)} disabled={submitting}>Davom etish</button>
            <button type="button" onClick={handleSubmit} disabled={submitting} className="btn btn--primary btn-submit-exam">
              {submitting ? 'Yuborilmoqda…' : 'Topshirish'}
            </button>
          </>
        )}
      >
        <div className="stack">
          {examNotice?.tone === 'error' && <div className="notice notice--error" role="alert"><p>{examNotice.text}</p></div>}
          <p>
            <span className="fig t-strong">{answeredCount}</span> ta savolga javob berilgan
            {unansweredCount > 0 && <>, <span className="fig t-strong">{unansweredCount}</span> tasi bo‘sh</>}.
            {unansweredCount > 0 ? ' Bo‘sh savolni ochish uchun raqamini bosing.' : ''}
          </p>
          {legend}
          {answerGrid((i) => { setCurrentIndex(i); setShowReviewModal(false); }, false)}
          <p className="help">Topshirgandan keyin javoblarni o‘zgartirib bo‘lmaydi.</p>
        </div>
      </Modal>
    </div>
  );
}
