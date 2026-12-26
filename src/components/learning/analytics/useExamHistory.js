import { useEffect, useState } from 'react';
import { supabase } from '../../../lib/supabase';

// { rows, failed }: finished exams, oldest first. Practice sets are not exams.
export function useExamHistory(userId, enabled) {
  const [state, setState] = useState({ rows: null, failed: false });
  useEffect(() => {
    if (!enabled) return undefined;
    let ignore = false;
    supabase.from('test_sessions').select('id, score, max_score, completed_at, test_id, mock_tests(subject, exam_system, title, question_count)')
      .eq('user_id', userId).eq('status', 'completed').is('learning_kind', null).order('completed_at', { ascending: true })
      .then(({ data, error }) => { if (!ignore) setState({ rows: data || [], failed: !!error }); });
    return () => { ignore = true; };
  }, [userId, enabled]);
  return state;
}
