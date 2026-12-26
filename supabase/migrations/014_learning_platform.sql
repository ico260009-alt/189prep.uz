-- ==============================================================================
-- 014: learning platform (daily set, topic practice, spaced repetition, goals,
--      study plan, topic statistics, AI explanations)
-- ==============================================================================
-- Run after 001-013. Additive: no table, column or function of 001-013 is dropped, and no
-- existing result, answer or profile value is changed. check_practice_answer keeps its
-- signature, messages and result (section 6 lists the two rules added to it).
--
-- Data written once: review_items / review_log are filled from existing attempts, so that a
-- student's past mistakes are in the revision queue from the first day.
--
-- Everything here is used by the Express API with the service role. Browsers get no direct
-- access: answer keys, premium analytics and quotas cannot be reached around the API.
--
-- "Today" is always the calendar day in Asia/Tashkent.
-- Rollback: docs/redesign/prod-backup/rollback_014.sql (keeps all data).
-- ==============================================================================

BEGIN;

-- Altering test_sessions waits for running exam requests, and everything else waits behind it.
-- Give up (nothing changed, run it again) instead of holding the site.
SET LOCAL lock_timeout = '10s';

-- After rollback_014.sql the data waits in schema learning_data_014: take it back.
DO $$
DECLARE t text;
BEGIN
    IF to_regnamespace('learning_data_014') IS NOT NULL THEN
        FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'learning_data_014' LOOP
            EXECUTE format('ALTER TABLE learning_data_014.%I SET SCHEMA public', t);
        END LOOP;
        DROP SCHEMA learning_data_014;
    END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 1. Settings and tables
-- ------------------------------------------------------------------------------
-- One place for every configurable number. The API reads the same rows.
CREATE TABLE IF NOT EXISTS public.learning_settings (
    key        text PRIMARY KEY,
    value      integer NOT NULL CHECK (value >= 0),
    note       text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.learning_settings (key, value, note) VALUES
    ('practice_free_daily', 20, 'Ordinary practice answers a free account may submit per day'),
    ('review_free_daily', 10, 'Scheduled reviews a free account may complete per day'),
    ('daily_reviews', 5, 'Daily 10: previously incorrect questions that are due'),
    ('daily_weak', 3, 'Daily 10: questions from the weakest topics'),
    ('daily_mixed', 2, 'Daily 10: mixed questions from the chosen subjects'),
    ('weak_window_days', 90, 'Topic statistics: how many days back answers count'),
    ('weak_min_sample', 5, 'Topic statistics: fewer distinct questions than this is not enough data'),
    ('weak_standard_sample', 10, 'Topic statistics: from this many distinct questions the category is not provisional'),
    ('ai_free_total', 3, 'AI explanations a free account may ever receive'),
    ('ai_premium_daily', 30, 'AI explanations a premium account may receive per day')
ON CONFLICT (key) DO NOTHING;

-- NULL for exams, custom tests and practice from before this migration.
ALTER TABLE public.test_sessions ADD COLUMN IF NOT EXISTS learning_kind text;
ALTER TABLE public.test_sessions ADD COLUMN IF NOT EXISTS learning_config jsonb;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'test_sessions_learning_kind_check') THEN
        ALTER TABLE public.test_sessions ADD CONSTRAINT test_sessions_learning_kind_check
            CHECK (learning_kind IS NULL OR (session_type = 'practice' AND learning_kind IN ('daily', 'topic', 'review', 'retry')));
    END IF;
END $$;
COMMENT ON COLUMN public.test_sessions.learning_kind IS
    'daily | topic | review | retry: one-answer-per-question practice with immediate feedback (migration 014). Only learning_submit_answer grades it.';
CREATE INDEX IF NOT EXISTS idx_test_sessions_learning ON public.test_sessions (user_id, started_at DESC) WHERE learning_kind IS NOT NULL;

ALTER TABLE public.session_questions ADD COLUMN IF NOT EXISTS time_spent_ms integer;

-- The bookmarks page has always read and written this column, but no migration created it.
ALTER TABLE public.bookmarks ADD COLUMN IF NOT EXISTS note_text text;

-- "The first / last answer of this student to this question."
CREATE INDEX IF NOT EXISTS idx_attempts_user_question ON public.attempts (user_id, question_id, created_at);
CREATE INDEX IF NOT EXISTS idx_attempts_user_created ON public.attempts (user_id, created_at);

CREATE TABLE IF NOT EXISTS public.learning_goals (
    user_id          uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    exam_system      text CHECK (exam_system IN ('dtm', 'milliy_sertifikat', 'alevel', 'sat', 'ielts', 'ap')),
    subjects         text[] NOT NULL DEFAULT '{}' CHECK (cardinality(subjects) <= 8),
    -- exact: profiles.exam_date is the day. approximate: it is the first day of exam_period.
    -- unknown: profiles.exam_date is NULL.
    exam_date_kind   text NOT NULL DEFAULT 'unknown' CHECK (exam_date_kind IN ('exact', 'approximate', 'unknown')),
    exam_period      text CHECK (exam_period ~ '^\d{4}-\d{2}$'),
    current_level    numeric CHECK (current_level >= 0),
    minutes_per_day  integer CHECK (minutes_per_day BETWEEN 10 AND 300),
    study_days       smallint[] NOT NULL DEFAULT '{}' CHECK (study_days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
    status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'skipped', 'completed')),
    completed_at     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.learning_goals IS
    'Study goal. The target score and exam date stay in profiles (target_score, exam_date), as before.';

-- Answers counted against a daily allowance. One row per student, day and allowance.
CREATE TABLE IF NOT EXISTS public.learning_usage (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    day     date NOT NULL,
    metric  text NOT NULL CHECK (metric IN ('practice', 'review')),
    used    integer NOT NULL DEFAULT 0 CHECK (used >= 0),
    PRIMARY KEY (user_id, day, metric)
);

CREATE TABLE IF NOT EXISTS public.daily_sets (
    user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    day         date NOT NULL,
    session_id  uuid NOT NULL UNIQUE REFERENCES public.test_sessions(id) ON DELETE CASCADE,
    composition jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, day)
);

-- stage: successes since the last mistake (0-3). The next review is due 1, 3, 7 and 21 days
-- after stage 0, 1, 2 and 3 was reached; a success at stage 3 makes the question mastered.
CREATE TABLE IF NOT EXISTS public.review_items (
    user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    question_id      uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
    status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'mastered')),
    stage            smallint NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 3),
    due_on           date,
    wrong_count      integer NOT NULL DEFAULT 1,
    review_count     integer NOT NULL DEFAULT 0,
    first_wrong_on   date NOT NULL,
    last_wrong_on    date NOT NULL,
    last_reviewed_on date,
    mastered_on      date,
    PRIMARY KEY (user_id, question_id),
    CHECK ((status = 'active') = (due_on IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_review_items_due ON public.review_items (user_id, due_on) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_review_items_question ON public.review_items (question_id);

CREATE TABLE IF NOT EXISTS public.review_log (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
    session_id  uuid REFERENCES public.test_sessions(id) ON DELETE SET NULL,
    day         date NOT NULL,
    result      text NOT NULL CHECK (result IN ('added', 'advanced', 'mastered', 'reset')),
    stage       smallint NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_review_log_user ON public.review_log (user_id, day DESC);
CREATE INDEX IF NOT EXISTS idx_review_log_question ON public.review_log (question_id);
CREATE INDEX IF NOT EXISTS idx_review_log_session ON public.review_log (session_id);
REVOKE ALL ON SEQUENCE public.review_log_id_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.study_plans (
    user_id      uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    version      integer NOT NULL DEFAULT 0,
    -- What the plan was made from; when it changes the plan is adjusted.
    inputs       jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- Topics the student added: [{"subject": "...", "topic": "..."}]
    focus        jsonb NOT NULL DEFAULT '[]'::jsonb,
    last_reason  text,
    generated_at timestamptz,
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.study_plan_tasks (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    day            date NOT NULL,
    position       smallint NOT NULL DEFAULT 0,
    kind           text NOT NULL CHECK (kind IN ('daily', 'review', 'topic', 'mixed', 'mock', 'analysis')),
    subject        text,
    topic          text,
    minutes        integer NOT NULL CHECK (minutes BETWEEN 1 AND 600),
    question_count integer CHECK (question_count BETWEEN 1 AND 200),
    payload        jsonb NOT NULL DEFAULT '{}'::jsonb,
    status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'missed', 'skipped')),
    completed_at   timestamptz,
    session_id     uuid REFERENCES public.test_sessions(id) ON DELETE SET NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_study_plan_tasks_user_day ON public.study_plan_tasks (user_id, day);
CREATE INDEX IF NOT EXISTS idx_study_plan_tasks_session ON public.study_plan_tasks (session_id) WHERE session_id IS NOT NULL;

-- Explanations that can be shown to any student with the same question version, language, mode
-- and answer. No student data is stored here.
CREATE TABLE IF NOT EXISTS public.ai_explanations (
    cache_key   text PRIMARY KEY,
    question_id uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
    mode        text NOT NULL,
    lang        text NOT NULL,
    content     jsonb NOT NULL,
    model       text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_explanations_question ON public.ai_explanations (question_id);

CREATE TABLE IF NOT EXISTS public.ai_explanation_requests (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    question_id   uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
    session_id    uuid REFERENCES public.test_sessions(id) ON DELETE SET NULL,
    cache_key     text NOT NULL,
    mode          text NOT NULL,
    lang          text NOT NULL,
    status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
    from_cache    boolean NOT NULL DEFAULT false,
    day           date NOT NULL,
    error_code    text,
    input_tokens  integer,
    output_tokens integer,
    created_at    timestamptz NOT NULL DEFAULT now(),
    finished_at   timestamptz
);
-- One explanation per student and key: asking again is free, two clicks are one request.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_requests_once ON public.ai_explanation_requests (user_id, cache_key) WHERE status <> 'failed';
CREATE INDEX IF NOT EXISTS idx_ai_requests_user_day ON public.ai_explanation_requests (user_id, day);
CREATE INDEX IF NOT EXISTS idx_ai_requests_question ON public.ai_explanation_requests (question_id);
CREATE INDEX IF NOT EXISTS idx_ai_requests_session ON public.ai_explanation_requests (session_id);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['learning_settings', 'learning_goals', 'learning_usage', 'daily_sets', 'review_items', 'review_log',
                             'study_plans', 'study_plan_tasks', 'ai_explanations', 'ai_explanation_requests'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role', t);
        EXECUTE format('GRANT SELECT ON public.%I TO service_role', t);
    END LOOP;
END $$;
-- Written by the API itself (the rest only through the functions below).
GRANT UPDATE ON public.study_plan_tasks TO service_role;

-- ------------------------------------------------------------------------------
-- 2. Helpers
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.learning_today() RETURNS date
LANGUAGE sql STABLE SET search_path = public AS $$ SELECT (now() AT TIME ZONE 'Asia/Tashkent')::date $$;

CREATE OR REPLACE FUNCTION public.learning_setting(p_key text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT value FROM public.learning_settings WHERE key = p_key
$$;

-- As has_active_subscription() (003) and isSubscriptionActive (shared/entitlements.js), for a
-- given student. Admins see everything, as in can_access_test().
CREATE OR REPLACE FUNCTION public.learning_is_premium(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce((SELECT NOT p.is_suspended AND (p.role = 'admin'
                            OR (p.subscription_tier IN ('plus', 'pro') AND p.subscription_until > now()))
                     FROM public.profiles p WHERE p.id = p_user_id), false)
$$;

CREATE OR REPLACE FUNCTION public.learning_text_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT nullif(btrim(regexp_replace(lower(translate(coalesce(p, ''), U&'\2018\2019\201B\02BB\02BC\02B9\0060\00B4', '''''''''''''''''')), '\s+', ' ', 'g')), '')
$$;

-- One key for the spellings of a subject that are in use. Any other name is its own key.
CREATE OR REPLACE FUNCTION public.learning_subject_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE k
        WHEN 'matematika' THEN 'matematika' WHEN 'математика' THEN 'matematika' WHEN 'mathematics' THEN 'matematika'
        WHEN 'math' THEN 'matematika' WHEN 'maths' THEN 'matematika'
        WHEN 'ona tili' THEN 'ona_tili' WHEN 'ona tili va adabiyot' THEN 'ona_tili' WHEN 'ona tili va adabiyoti' THEN 'ona_tili'
        WHEN 'o''zbek tili' THEN 'ona_tili' WHEN 'o''zbek tili va adabiyoti' THEN 'ona_tili' WHEN 'o''zbek tili va adabiyot' THEN 'ona_tili'
        WHEN 'tarix' THEN 'tarix' WHEN 'o''zbekiston tarixi' THEN 'tarix' WHEN 'история' THEN 'tarix'
        WHEN 'ingliz tili' THEN 'ingliz_tili' WHEN 'english' THEN 'ingliz_tili' WHEN 'английский язык' THEN 'ingliz_tili'
        WHEN 'physics' THEN 'fizika' WHEN 'физика' THEN 'fizika'
        WHEN 'chemistry' THEN 'kimyo' WHEN 'химия' THEN 'kimyo'
        WHEN 'biology' THEN 'biologiya' WHEN 'биология' THEN 'biologiya'
        WHEN 'география' THEN 'geografiya' WHEN 'geography' THEN 'geografiya'
        WHEN 'rus tili' THEN 'rus_tili' WHEN 'rus tili va adabiyoti' THEN 'rus_tili' WHEN 'русский язык' THEN 'rus_tili'
        ELSE k END
    FROM (SELECT public.learning_text_key(p) AS k) x
$$;

-- NULL means "not classified": a missing or catch-all topic is never guessed.
CREATE OR REPLACE FUNCTION public.learning_topic_key(p_topic text, p_subject_key text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE
        WHEN k IS NULL OR k IN ('umumiy', 'general', 'aralash', 'mixed', 'boshqa', 'boshqalar', 'other', 'misc', 'общее', 'разное', 'другое', '-', 'n/a', 'none', 'test', 'mavzu') THEN NULL
        WHEN public.learning_subject_key(k) = p_subject_key THEN NULL
        WHEN k IN ('алгебра') THEN 'algebra'
        WHEN k IN ('geometry', 'геометрия') THEN 'geometriya'
        WHEN k IN ('trigonometry', 'тригонометрия') THEN 'trigonometriya'
        WHEN k IN ('statistics', 'статистика') THEN 'statistika'
        WHEN k IN ('functions', 'функции') THEN 'funksiyalar'
        WHEN k IN ('combinatorics', 'комбинаторика') THEN 'kombinatorika'
        ELSE k END
    FROM (SELECT public.learning_text_key(p_topic) AS k) x
$$;

-- Every question with its place in the taxonomy, and whether practice can use it (approved,
-- complete, gradable without a PDF, no essay). Kept up to date by triggers: working this out for
-- the whole bank takes about a millisecond per question, too slow for a request.
-- In a DTM paper the subject and the points follow from the question's position (1-30
-- compulsory: 10 mother tongue, 10 mathematics, 10 history; 31-60 first subject; 61-90 second),
-- as in the exam itself.
CREATE TABLE IF NOT EXISTS public.learning_questions (
    id            uuid PRIMARY KEY REFERENCES public.questions(id) ON DELETE CASCADE,
    test_id       uuid NOT NULL REFERENCES public.mock_tests(id) ON DELETE CASCADE,
    exam_system   text,
    subject       text,
    topic         text,
    topic_label   text,
    subtopic      text,
    difficulty    text,
    question_type text NOT NULL,
    block         text,
    points        numeric,
    served        boolean NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learning_questions_test ON public.learning_questions (test_id);
CREATE INDEX IF NOT EXISTS idx_learning_questions_topic ON public.learning_questions (exam_system, subject, topic) WHERE served;
ALTER TABLE public.learning_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_questions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.learning_questions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.learning_questions TO service_role;

-- Whether an exam can be started on a test (exam_question_set, 012), which checks each of its
-- questions again. NULL: something changed since; learning_catalog works it out once.
CREATE TABLE IF NOT EXISTS public.learning_tests (
    test_id uuid PRIMARY KEY REFERENCES public.mock_tests(id) ON DELETE CASCADE,
    ready   boolean
);
ALTER TABLE public.learning_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_tests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.learning_tests FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.learning_tests TO service_role;

CREATE OR REPLACE FUNCTION public.learning_index_questions(p_question_ids uuid[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    INSERT INTO public.learning_questions (id, test_id, exam_system, subject, topic, topic_label, subtopic, difficulty, question_type, block, points, served)
    SELECT x.id, x.test_id, x.exam_system, x.subject, public.learning_topic_key(x.topic, x.subject), nullif(btrim(x.topic), ''), nullif(btrim(x.subtopic), ''),
           x.difficulty, x.question_type, x.block, x.points, x.served
    FROM (
        SELECT q.id, q.test_id, mt.exam_system, q.topic, q.subtopic, q.difficulty, q.question_type,
               q.status IN ('approved', 'published') AND q.question_type <> 'essay' AND public.question_problem(q, false) IS NULL AS served,
               public.exam_question_points(mt.exam_system, q.order_num, q.points) AS points,
               CASE WHEN mt.exam_system = 'dtm' THEN CASE WHEN q.order_num <= 30 THEN 'core' WHEN q.order_num <= 60 THEN 'main1' ELSE 'main2' END END AS block,
               CASE WHEN mt.exam_system = 'dtm' AND position('|' IN mt.subject) > 0 THEN
                        CASE WHEN q.order_num <= 10 THEN 'ona_tili' WHEN q.order_num <= 20 THEN 'matematika' WHEN q.order_num <= 30 THEN 'tarix'
                             WHEN q.order_num <= 60 THEN public.learning_subject_key(split_part(mt.subject, '|', 1))
                             ELSE public.learning_subject_key(split_part(mt.subject, '|', 2)) END
                    WHEN position('|' IN coalesce(mt.subject, '')) = 0 THEN public.learning_subject_key(mt.subject) END AS subject
        FROM public.questions q JOIN public.mock_tests mt ON mt.id = q.test_id
        WHERE q.id = ANY (p_question_ids)
    ) x
    ON CONFLICT (id) DO UPDATE SET test_id = EXCLUDED.test_id, exam_system = EXCLUDED.exam_system, subject = EXCLUDED.subject, topic = EXCLUDED.topic,
        topic_label = EXCLUDED.topic_label, subtopic = EXCLUDED.subtopic, difficulty = EXCLUDED.difficulty, question_type = EXCLUDED.question_type,
        block = EXCLUDED.block, points = EXCLUDED.points, served = EXCLUDED.served
$$;
CREATE OR REPLACE FUNCTION public.learning_mark_tests(p_test_ids uuid[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    INSERT INTO public.learning_tests (test_id, ready) SELECT mt.id, NULL FROM public.mock_tests mt WHERE mt.id = ANY (p_test_ids) ORDER BY mt.id
    ON CONFLICT (test_id) DO UPDATE SET ready = NULL
$$;
-- On questions: once per statement, so that saving a whole paper stays quick.
CREATE OR REPLACE FUNCTION public.learning_index_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF TG_TABLE_NAME = 'mock_tests' THEN
        IF TG_OP = 'UPDATE' THEN PERFORM public.learning_index_questions(ARRAY(SELECT q.id FROM public.questions q WHERE q.test_id = NEW.id)); END IF;
        PERFORM public.learning_mark_tests(ARRAY[NEW.id]);
        RETURN NULL;
    END IF;
    IF TG_OP <> 'DELETE' THEN
        PERFORM public.learning_index_questions(ARRAY(SELECT n.id FROM new_rows n));
        PERFORM public.learning_mark_tests(ARRAY(SELECT DISTINCT n.test_id FROM new_rows n));
    END IF;
    IF TG_OP <> 'INSERT' THEN
        PERFORM public.learning_mark_tests(ARRAY(SELECT DISTINCT o.test_id FROM old_rows o));
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_learning_index_insert ON public.questions;
CREATE TRIGGER trg_learning_index_insert AFTER INSERT ON public.questions
    REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.learning_index_changed();
DROP TRIGGER IF EXISTS trg_learning_index_update ON public.questions;
CREATE TRIGGER trg_learning_index_update AFTER UPDATE ON public.questions
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.learning_index_changed();
DROP TRIGGER IF EXISTS trg_learning_index_delete ON public.questions;
CREATE TRIGGER trg_learning_index_delete AFTER DELETE ON public.questions
    REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION public.learning_index_changed();
DROP TRIGGER IF EXISTS trg_learning_index ON public.mock_tests;
CREATE TRIGGER trg_learning_index AFTER INSERT OR UPDATE OF subject, exam_system, question_count ON public.mock_tests
    FOR EACH ROW EXECUTE FUNCTION public.learning_index_changed();
SELECT public.learning_index_questions(ARRAY(SELECT id FROM public.questions));
INSERT INTO public.learning_tests (test_id, ready)
SELECT mt.id, (SELECT s.ready FROM public.exam_question_set(mt.id) s) FROM public.mock_tests mt
ON CONFLICT (test_id) DO UPDATE SET ready = EXCLUDED.ready;

-- As was_served_question() (003), for a given student.
CREATE OR REPLACE FUNCTION public.learning_was_served(p_user_id uuid, p_question_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.attempts a WHERE a.user_id = p_user_id AND a.question_id = p_question_id)
        OR EXISTS (SELECT 1 FROM public.bookmarks b WHERE b.user_id = p_user_id AND b.question_id = p_question_id)
        OR EXISTS (SELECT 1 FROM public.session_questions sq JOIN public.test_sessions ts ON ts.id = sq.session_id
                   WHERE sq.question_id = p_question_id AND ts.user_id = p_user_id)
        OR EXISTS (SELECT 1 FROM public.questions q JOIN public.test_sessions ts ON ts.test_id = q.test_id
                   WHERE q.id = p_question_id AND ts.user_id = p_user_id AND ts.session_type = 'exam')
$$;

-- Has the student ever answered it? An exam also records the questions that were left blank.
CREATE OR REPLACE FUNCTION public.learning_was_answered(p_user_id uuid, p_question_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM public.attempts a WHERE a.user_id = p_user_id AND a.question_id = p_question_id AND btrim(coalesce(a.user_answer, '')) <> '')
$$;

-- Can this student practise this question now? Visible and paid for, or given to them before;
-- never while its key is sealed (an exam in progress, a scheduled mock: 008).
CREATE OR REPLACE FUNCTION public.learning_can_practise(p_user_id uuid, p_question_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.learning_questions l JOIN public.mock_tests mt ON mt.id = l.test_id
        WHERE l.id = p_question_id AND l.served
          AND ((NOT mt.is_hidden AND (NOT mt.is_premium OR public.learning_is_premium(p_user_id)))
               OR public.learning_was_served(p_user_id, l.id))
          AND NOT public.answer_key_locked_for(p_user_id, l.test_id))
$$;

-- ------------------------------------------------------------------------------
-- 3. Spaced repetition
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.learning_review_days(p_stage integer) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT (ARRAY[1, 3, 7, 21])[p_stage + 1] $$;

-- The only writer of review_items. A correct answer moves a question on only when it is due, so
-- repeating it on the same day changes nothing. A wrong answer always starts it again.
-- p_advance = false records nothing for a correct answer (allowance used up).
CREATE OR REPLACE FUNCTION public.learning_apply_review(
    p_user_id uuid, p_question_id uuid, p_session_id uuid, p_correct boolean, p_day date, p_advance boolean DEFAULT true
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    r public.review_items%ROWTYPE;
    v_result text;
BEGIN
    IF NOT p_correct THEN
        INSERT INTO public.review_items AS i (user_id, question_id, stage, due_on, first_wrong_on, last_wrong_on)
        VALUES (p_user_id, p_question_id, 0, p_day + public.learning_review_days(0), p_day, p_day)
        ON CONFLICT (user_id, question_id) DO UPDATE SET
            status = 'active', stage = 0, due_on = p_day + public.learning_review_days(0), mastered_on = NULL,
            wrong_count = i.wrong_count + 1, last_wrong_on = p_day, last_reviewed_on = p_day,
            review_count = i.review_count + CASE WHEN i.due_on <= p_day THEN 1 ELSE 0 END
        RETURNING * INTO r;
        v_result := CASE WHEN r.wrong_count = 1 THEN 'added' ELSE 'reset' END;
    ELSE
        SELECT * INTO r FROM public.review_items WHERE user_id = p_user_id AND question_id = p_question_id FOR UPDATE;
        IF NOT FOUND THEN RETURN NULL; END IF;
        IF r.status = 'active' AND r.due_on <= p_day AND p_advance THEN
            UPDATE public.review_items SET
                status = CASE WHEN r.stage = 3 THEN 'mastered' ELSE 'active' END,
                stage = least(r.stage + 1, 3),
                due_on = CASE WHEN r.stage = 3 THEN NULL ELSE p_day + public.learning_review_days(r.stage + 1) END,
                mastered_on = CASE WHEN r.stage = 3 THEN p_day END,
                review_count = r.review_count + 1, last_reviewed_on = p_day
            WHERE user_id = p_user_id AND question_id = p_question_id RETURNING * INTO r;
            v_result := CASE WHEN r.status = 'mastered' THEN 'mastered' ELSE 'advanced' END;
        ELSE
            v_result := 'unchanged';
        END IF;
    END IF;
    IF v_result <> 'unchanged' THEN
        INSERT INTO public.review_log (user_id, question_id, session_id, day, result, stage)
        VALUES (p_user_id, p_question_id, p_session_id, p_day, v_result, r.stage);
    END IF;
    RETURN jsonb_build_object('result', v_result, 'stage', r.stage, 'status', r.status, 'dueOn', r.due_on, 'wrongCount', r.wrong_count);
END;
$$;

-- Mistakes made in exams, custom tests and the older practice. (learning_submit_answer calls
-- learning_apply_review itself.) An unanswered question or an essay is not a mistake to revise.
-- A scheduled review done in the older practice uses the review allowance, as in a retry set
-- (otherwise that path would be unlimited reviews); one that comes up in an exam does not.
-- A problem here must never cost a student their exam result, so it is only logged.
CREATE OR REPLACE FUNCTION public.attempts_to_reviews() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a record; v_advance boolean;
BEGIN
    BEGIN
        -- Items before the allowance, as in learning_submit_answer, so the two cannot deadlock.
        PERFORM 1 FROM public.review_items i WHERE (i.user_id, i.question_id) IN (SELECT n.user_id, n.question_id FROM new_attempts n)
        ORDER BY i.user_id, i.question_id FOR UPDATE;
        FOR a IN
            SELECT n.user_id, n.question_id, n.session_id, n.is_correct,
                   coalesce(s.session_type = 'practice', false) AND NOT public.learning_is_premium(n.user_id) AS limited
            FROM new_attempts n JOIN public.questions q ON q.id = n.question_id
            LEFT JOIN public.test_sessions s ON s.id = n.session_id
            WHERE s.learning_kind IS NULL AND q.question_type <> 'essay' AND btrim(coalesce(n.user_answer, '')) <> ''
            ORDER BY n.user_id, n.question_id, n.created_at
        LOOP
            v_advance := true;
            IF a.limited AND EXISTS (SELECT 1 FROM public.review_items i WHERE i.user_id = a.user_id AND i.question_id = a.question_id
                                     AND i.status = 'active' AND i.due_on <= public.learning_today()) THEN
                v_advance := public.learning_charge(a.user_id, 'review', public.learning_setting('review_free_daily'));
            END IF;
            PERFORM public.learning_apply_review(a.user_id, a.question_id, a.session_id, a.is_correct, public.learning_today(), v_advance);
        END LOOP;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'Revision schedule not updated: % (%)', SQLERRM, SQLSTATE;
    END;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_attempts_to_reviews ON public.attempts;
CREATE TRIGGER trg_attempts_to_reviews AFTER INSERT ON public.attempts
    REFERENCING NEW TABLE AS new_attempts FOR EACH STATEMENT EXECUTE FUNCTION public.attempts_to_reviews();

-- Past answers, in the order they were given, from the first wrong one on. Safe to run again: of a
-- question that already has a schedule only what came after its last entry is replayed (answers
-- given while this migration was rolled back), and nothing if none of that was wrong.
DO $$
DECLARE a record;
BEGIN
    FOR a IN
        SELECT t.user_id, t.question_id, t.session_id, t.is_correct, (t.created_at AT TIME ZONE 'Asia/Tashkent')::date AS day
        FROM public.attempts t JOIN public.questions q ON q.id = t.question_id AND q.question_type <> 'essay'
        JOIN (SELECT x.user_id, x.question_id, min(x.created_at) AS since FROM public.attempts x
              LEFT JOIN (SELECT user_id, question_id, max(created_at) AS at FROM public.review_log GROUP BY 1, 2) g USING (user_id, question_id)
              WHERE NOT x.is_correct AND btrim(coalesce(x.user_answer, '')) <> '' AND (g.at IS NULL OR x.created_at > g.at)
              GROUP BY 1, 2) w USING (user_id, question_id)
        WHERE btrim(coalesce(t.user_answer, '')) <> '' AND t.created_at >= w.since
        ORDER BY t.user_id, t.question_id, t.created_at, t.id
    LOOP
        PERFORM public.learning_apply_review(a.user_id, a.question_id, a.session_id, a.is_correct, a.day);
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 4. Choosing questions
-- ------------------------------------------------------------------------------
-- What the bank offers, for everyone with (or without) a subscription. The API caches it.
CREATE OR REPLACE FUNCTION public.learning_catalog(p_premium boolean) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    -- A test an admin is saving right now is skipped here and checked below, without waiting.
    UPDATE public.learning_tests t SET ready = (SELECT s.ready FROM public.exam_question_set(t.test_id) s)
    WHERE t.test_id IN (SELECT x.test_id FROM public.learning_tests x WHERE x.ready IS NULL ORDER BY x.test_id FOR UPDATE SKIP LOCKED);
    SELECT jsonb_build_object(
        'topics', coalesce((
            SELECT jsonb_agg(jsonb_build_object('examSystem', c.exam_system, 'subject', c.subject, 'topic', c.topic, 'label', c.label,
                                                'count', c.n, 'easy', c.easy, 'medium', c.medium, 'hard', c.hard, 'points', c.points)
                             ORDER BY c.exam_system, c.subject, c.topic)
            FROM (SELECT l.exam_system, l.subject, l.topic, mode() WITHIN GROUP (ORDER BY l.topic_label) AS label, count(*) AS n,
                         count(*) FILTER (WHERE l.difficulty = 'easy') AS easy, count(*) FILTER (WHERE l.difficulty = 'medium') AS medium,
                         count(*) FILTER (WHERE l.difficulty = 'hard') AS hard, round(avg(l.points), 2) AS points
                  FROM public.learning_questions l JOIN public.mock_tests mt ON mt.id = l.test_id
                  WHERE l.served AND NOT mt.is_hidden AND (p_premium OR NOT mt.is_premium) AND l.subject IS NOT NULL
                    AND (mt.available_from IS NULL OR mt.available_from <= now()) AND (mt.available_until IS NULL OR mt.available_until < now())
                  GROUP BY 1, 2, 3) c), '[]'::jsonb),
        'mocks', coalesce((
            SELECT jsonb_agg(jsonb_build_object('id', mt.id, 'title', mt.title, 'examSystem', mt.exam_system, 'subject', mt.subject,
                       'subjects', (SELECT jsonb_agg(public.learning_subject_key(s) ORDER BY n) FROM unnest(string_to_array(mt.subject, '|')) WITH ORDINALITY u(s, n) WHERE btrim(s) <> ''),
                       'minutes', mt.duration_minutes, 'questions', mt.question_count, 'premium', mt.is_premium,
                       'from', mt.available_from, 'until', mt.available_until) ORDER BY mt.created_at DESC)
            FROM public.mock_tests mt LEFT JOIN public.learning_tests r ON r.test_id = mt.id
            WHERE NOT mt.is_hidden AND (mt.available_until IS NULL OR mt.available_until > now())
              AND CASE WHEN r.ready IS NULL THEN (SELECT s.ready FROM public.exam_question_set(mt.id) s) ELSE r.ready END), '[]'::jsonb))
$$;

-- Candidates for a set: per topic the questions this student has not seen, then those seen
-- longest ago. No text and no key. p_filter: examSystem, subjects [], topics [{subject, topic}],
-- difficulties [], perTopic, limit.
CREATE OR REPLACE FUNCTION public.learning_pool(p_user_id uuid, p_filter jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH tests AS MATERIALIZED (
        SELECT mt.id FROM public.mock_tests mt
        WHERE NOT mt.is_hidden AND (NOT mt.is_premium OR public.learning_is_premium(p_user_id))
          AND (p_filter->>'examSystem' IS NULL OR mt.exam_system = p_filter->>'examSystem')
          AND NOT public.answer_key_locked_for(p_user_id, mt.id)
    ), ranked AS (
        SELECT l.id, l.subject, l.topic, l.subtopic, l.difficulty, l.points, s.day, s.is_correct, i.status, i.due_on,
               row_number() OVER (PARTITION BY l.subject, l.topic ORDER BY s.day NULLS FIRST, random()) AS n
        FROM public.learning_questions l
        -- The last answer, by index: joining all of a student's answers at once took a second for one with thousands.
        LEFT JOIN LATERAL (
            SELECT a.is_correct, (a.created_at AT TIME ZONE 'Asia/Tashkent')::date AS day
            FROM public.attempts a WHERE a.user_id = p_user_id AND a.question_id = l.id AND a.user_answer IS NOT NULL
            ORDER BY a.created_at DESC LIMIT 1) s ON true
        LEFT JOIN public.review_items i ON i.user_id = p_user_id AND i.question_id = l.id
        WHERE l.test_id IN (SELECT id FROM tests) AND l.served AND l.subject IS NOT NULL
          AND (jsonb_array_length(coalesce(p_filter->'subjects', '[]')) = 0 OR p_filter->'subjects' ? l.subject)
          AND (jsonb_array_length(coalesce(p_filter->'topics', '[]')) = 0
               OR p_filter->'topics' @> jsonb_build_array(jsonb_build_object('subject', l.subject, 'topic', l.topic)))
          AND (jsonb_array_length(coalesce(p_filter->'difficulties', '[]')) = 0 OR p_filter->'difficulties' ? l.difficulty)
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'subject', r.subject, 'topic', r.topic, 'subtopic', r.subtopic, 'difficulty', r.difficulty,
                                                 'points', r.points, 'lastDay', r.day, 'lastCorrect', r.is_correct,
                                                 'review', r.status, 'dueOn', r.due_on) ORDER BY r.n), '[]'::jsonb)
    FROM (SELECT * FROM ranked WHERE n <= least(coalesce((p_filter->>'perTopic')::int, 30), 200)
          ORDER BY n LIMIT least(coalesce((p_filter->>'limit')::int, 600), 2000)) r
$$;

-- ------------------------------------------------------------------------------
-- 5. Sessions
-- ------------------------------------------------------------------------------
-- p_kind daily: one set per student and day. A second request, also a simultaneous one, gets the
-- set that exists. Returns {sessionId, created, count}.
CREATE OR REPLACE FUNCTION public.learning_start_session(p_user_id uuid, p_kind text, p_question_ids uuid[], p_config jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_ids uuid[];
    v_session uuid;
    v_day date := public.learning_today();
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND NOT is_suspended) THEN
        RAISE EXCEPTION 'Account suspended';
    END IF;
    IF p_kind = 'daily' THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('daily:' || p_user_id::text, 14));
        SELECT session_id INTO v_session FROM public.daily_sets WHERE user_id = p_user_id AND day = v_day;
        IF FOUND THEN
            RETURN jsonb_build_object('sessionId', v_session, 'created', false,
                                      'count', (SELECT cardinality(question_ids) FROM public.test_sessions WHERE id = v_session));
        END IF;
    END IF;
    IF coalesce(cardinality(p_question_ids), 0) > 200 THEN RAISE EXCEPTION 'Too many questions'; END IF;

    SELECT array_agg(x.id ORDER BY x.n) INTO v_ids
    FROM (SELECT i.id, min(i.n) AS n FROM unnest(p_question_ids) WITH ORDINALITY AS i(id, n) GROUP BY i.id) x
    WHERE public.learning_can_practise(p_user_id, x.id)
      -- A retry is of questions the student has met; new ones come from the pool, by its rules.
      AND (p_kind <> 'retry' OR public.learning_was_served(p_user_id, x.id));
    IF v_ids IS NULL THEN RAISE EXCEPTION 'No accessible questions in this selection'; END IF;

    INSERT INTO public.test_sessions (user_id, status, session_type, started_at, question_ids, question_total, learning_kind, learning_config)
    VALUES (p_user_id, 'in_progress', 'practice', now(), v_ids, cardinality(v_ids), p_kind, coalesce(p_config, '{}'::jsonb))
    RETURNING id INTO v_session;
    INSERT INTO public.session_questions (session_id, question_id) SELECT v_session, q FROM unnest(v_ids) q;
    IF p_kind = 'daily' THEN
        INSERT INTO public.daily_sets (user_id, day, session_id, composition)
        VALUES (p_user_id, v_day, v_session, coalesce(p_config->'composition', '{}'::jsonb));
        -- Sets too old to be continued are closed with what was answered.
        PERFORM public.learning_close_session(d.session_id) FROM public.daily_sets d JOIN public.test_sessions t ON t.id = d.session_id
        WHERE d.user_id = p_user_id AND d.day < v_day - 1 AND t.status = 'in_progress';
    END IF;
    RETURN jsonb_build_object('sessionId', v_session, 'created', true, 'count', cardinality(v_ids));
END;
$$;

-- What the student may know about an answered question.
CREATE OR REPLACE FUNCTION public.learning_answer_json(q public.questions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT jsonb_build_object(
        'correctOptionIndex', CASE WHEN q.question_type IN ('mcq', 'matching', 'true_false') THEN public.question_correct_index(q) ELSE q.correct_option_index END,
        'correctAnswer', q.correct_answer_text, 'explanationUz', q.explanation_uz, 'explanationRu', q.explanation_ru)
$$;

-- A session as its student sees it, in order. The key and explanation of a question are there
-- only after its answer, and not while its test is sealed for the student. NULL: not theirs.
CREATE OR REPLACE FUNCTION public.learning_session(p_user_id uuid, p_session_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT jsonb_build_object(
        'id', s.id, 'kind', s.learning_kind, 'config', s.learning_config, 'status', s.status, 'startedAt', s.started_at, 'completedAt', s.completed_at,
        'day', (SELECT d.day FROM public.daily_sets d WHERE d.session_id = s.id),
        'questions', (
            SELECT jsonb_agg(jsonb_build_object(
                       'id', c.id, 'text', c.text, 'imageUrl', c.image_url, 'options', c.options, 'questionType', c.question_type,
                       'difficulty', c.difficulty, 'subject', l.subject, 'topic', l.topic, 'topicLabel', c.topic, 'subtopic', c.subtopic,
                       'bookmarked', EXISTS (SELECT 1 FROM public.bookmarks b WHERE b.user_id = p_user_id AND b.question_id = c.id),
                       'answered', sq.is_answered, 'timeMs', sq.time_spent_ms,
                       'result', CASE WHEN sq.is_answered THEN
                            jsonb_build_object('userAnswer', a.user_answer, 'isCorrect', a.is_correct, 'hadMistake', a.had_mistake)
                            || CASE WHEN public.answer_key_locked_for(p_user_id, c.test_id) THEN '{"locked": true}'::jsonb ELSE public.learning_answer_json(c) END END
                   ) ORDER BY i.n)
            FROM unnest(s.question_ids) WITH ORDINALITY AS i(id, n)
            JOIN public.session_questions sq ON sq.session_id = s.id AND sq.question_id = i.id
            JOIN public.question_versions v ON v.id = sq.version_id
            CROSS JOIN LATERAL jsonb_populate_record(NULL::public.questions, v.content) c
            LEFT JOIN public.learning_questions l ON l.id = i.id
            LEFT JOIN LATERAL (
                SELECT t.user_answer, t.is_correct,
                       EXISTS (SELECT 1 FROM public.attempts e WHERE e.user_id = p_user_id AND e.question_id = i.id AND NOT e.is_correct
                               AND e.user_answer IS NOT NULL AND e.created_at < t.created_at) AS had_mistake
                FROM public.attempts t WHERE t.session_id = s.id AND t.question_id = i.id ORDER BY t.created_at LIMIT 1) a ON true))
    FROM public.test_sessions s
    WHERE s.id = p_session_id AND s.user_id = p_user_id AND s.learning_kind IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.learning_usage_json(p_user_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT jsonb_build_object('premium', x.premium, 'day', x.day,
        'resetAt', ((x.day + 1)::timestamp AT TIME ZONE 'Asia/Tashkent'),
        'practice', jsonb_build_object('used', x.p, 'limit', CASE WHEN NOT x.premium THEN x.pl END, 'remaining', CASE WHEN NOT x.premium THEN greatest(x.pl - x.p, 0) END),
        'review', jsonb_build_object('used', x.r, 'limit', CASE WHEN NOT x.premium THEN x.rl END, 'remaining', CASE WHEN NOT x.premium THEN greatest(x.rl - x.r, 0) END))
    FROM (SELECT public.learning_is_premium(p_user_id) AS premium, public.learning_today() AS day,
                 public.learning_setting('practice_free_daily') AS pl, public.learning_setting('review_free_daily') AS rl,
                 coalesce((SELECT used FROM public.learning_usage WHERE user_id = p_user_id AND day = public.learning_today() AND metric = 'practice'), 0) AS p,
                 coalesce((SELECT used FROM public.learning_usage WHERE user_id = p_user_id AND day = public.learning_today() AND metric = 'review'), 0) AS r) x
$$;

-- Takes one unit of today's allowance. false: nothing left. The row is locked by the upsert, so
-- answers sent at the same time from several devices cannot pass the limit together.
CREATE OR REPLACE FUNCTION public.learning_charge(p_user_id uuid, p_metric text, p_limit integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
    IF p_limit IS NOT NULL AND p_limit <= 0 THEN RETURN false; END IF;
    INSERT INTO public.learning_usage AS u (user_id, day, metric, used) VALUES (p_user_id, public.learning_today(), p_metric, 1)
    ON CONFLICT (user_id, day, metric) DO UPDATE SET used = u.used + 1 WHERE p_limit IS NULL OR u.used < p_limit
    RETURNING used INTO v;
    RETURN v IS NOT NULL;
END;
$$;

-- Ends a session: completed with what was answered, abandoned when nothing was.
CREATE OR REPLACE FUNCTION public.learning_close_session(p_session_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s public.test_sessions%ROWTYPE;
    v_answered integer; v_correct integer; v_ms bigint;
BEGIN
    SELECT * INTO STRICT s FROM public.test_sessions WHERE id = p_session_id FOR UPDATE;
    IF s.status <> 'in_progress' THEN RETURN s.status; END IF;
    SELECT count(*) FILTER (WHERE sq.is_answered), sum(sq.time_spent_ms) FILTER (WHERE sq.is_answered) INTO v_answered, v_ms
    FROM public.session_questions sq WHERE sq.session_id = s.id;
    SELECT count(DISTINCT a.question_id) FILTER (WHERE a.is_correct) INTO v_correct FROM public.attempts a WHERE a.session_id = s.id;
    UPDATE public.test_sessions SET
        status = CASE WHEN v_answered > 0 THEN 'completed' ELSE 'abandoned' END, completed_at = now(),
        score = v_correct, max_score = cardinality(s.question_ids), correct_count = v_correct, answered_count = v_answered,
        time_spent_seconds = round(coalesce(v_ms, 0) / 1000.0)
    WHERE id = s.id RETURNING status INTO s.status;
    IF v_answered > 0 THEN
        -- The task the set was started for. If the plan was rebuilt while the set was open, that
        -- task is gone: then today's task of the same kind and topic. A set finished after
        -- midnight completes the task of its own day, even if that was marked as missed.
        UPDATE public.study_plan_tasks t SET status = 'completed', completed_at = now(), session_id = s.id
        WHERE t.user_id = s.user_id AND t.id = CASE WHEN s.learning_kind = 'daily' THEN
            (SELECT d2.id FROM public.study_plan_tasks d2 JOIN public.daily_sets d ON d.session_id = s.id AND d.user_id = d2.user_id AND d.day = d2.day
             WHERE d2.user_id = s.user_id AND d2.kind = 'daily' AND d2.status IN ('pending', 'missed') LIMIT 1)
        WHEN s.learning_config ? 'planTaskId' THEN
            (SELECT x.id FROM public.study_plan_tasks x
             WHERE x.user_id = s.user_id
               AND ((x.id::text = s.learning_config->>'planTaskId' AND x.status IN ('pending', 'missed'))
                    OR (x.status = 'pending' AND x.day = public.learning_today()
                        AND NOT EXISTS (SELECT 1 FROM public.study_plan_tasks o WHERE o.user_id = s.user_id AND o.id::text = s.learning_config->>'planTaskId')
                        AND x.kind = CASE WHEN s.learning_kind = 'review' THEN 'review'
                                          WHEN jsonb_array_length(coalesce(s.learning_config->'topics', '[]')) > 0 THEN 'topic' ELSE 'mixed' END
                        AND x.topic IS NOT DISTINCT FROM coalesce(s.learning_config->'topics'->0->>'topic', s.learning_config->>'topic')
                        AND (x.subject IS NULL OR x.subject = s.learning_config->>'subject')))
             ORDER BY (x.id::text = s.learning_config->>'planTaskId') DESC, x.position LIMIT 1) END;
    END IF;
    RETURN s.status;
END;
$$;

CREATE OR REPLACE FUNCTION public.learning_finish_session(p_user_id uuid, p_session_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.test_sessions WHERE id = p_session_id AND user_id = p_user_id AND learning_kind IS NOT NULL) THEN
        RAISE EXCEPTION 'Invalid session';
    END IF;
    RETURN public.learning_close_session(p_session_id);
END;
$$;

-- Grades one answer. The first submission counts; sending it again returns the same verdict and
-- changes and charges nothing.
--   topic    1 of the daily practice allowance
--   daily    free. A scheduled review in it counts towards the review allowance.
--   review   1 of the daily review allowance per scheduled review
--   retry    free: questions this student has answered before (one left blank in an exam is new). When the review allowance is used
--            up, a correct answer to a scheduled review is graded but does not move it on.
-- Premium: no allowance.
CREATE OR REPLACE FUNCTION public.learning_submit_answer(
    p_user_id uuid, p_session_id uuid, p_question_id uuid, p_answer text, p_time_ms integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s public.test_sessions%ROWTYPE;
    sq public.session_questions%ROWTYPE;
    q public.questions%ROWTYPE;
    v_answer text := btrim(coalesce(p_answer, ''));
    v_today date := public.learning_today();
    v_premium boolean := public.learning_is_premium(p_user_id);
    v_due boolean; v_advance boolean := true; v_correct boolean; v_repeat boolean := false;
    v_review jsonb; v_answered integer; v_right integer;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND NOT is_suspended) THEN RAISE EXCEPTION 'Account suspended'; END IF;
    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id AND user_id = p_user_id AND learning_kind IS NOT NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid session'; END IF;
    SELECT * INTO sq FROM public.session_questions WHERE session_id = p_session_id AND question_id = p_question_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Question not found in this session'; END IF;
    SELECT r.* INTO STRICT q FROM public.question_versions v, LATERAL jsonb_populate_record(NULL::public.questions, v.content) r WHERE v.id = sq.version_id;
    IF public.answer_key_locked_for(p_user_id, q.test_id) THEN RAISE EXCEPTION 'Question is locked until its exam is over'; END IF;

    IF sq.is_answered THEN
        v_repeat := true;
        SELECT a.is_correct INTO v_correct FROM public.attempts a WHERE a.session_id = s.id AND a.question_id = p_question_id ORDER BY a.created_at LIMIT 1;
    ELSE
        IF s.status <> 'in_progress' THEN RAISE EXCEPTION 'Session closed'; END IF;
        -- A set begun before midnight can be finished the next day, not later.
        IF s.learning_kind = 'daily' AND EXISTS (SELECT 1 FROM public.daily_sets d WHERE d.session_id = s.id AND d.day < v_today - 1) THEN
            RAISE EXCEPTION 'Session closed';
        END IF;
        IF v_answer = '' OR length(v_answer) > 2000 THEN RAISE EXCEPTION 'Answer is required'; END IF;

        -- Locked: the same question answered in two sessions at once is one review, charged once.
        PERFORM 1 FROM public.review_items i WHERE i.user_id = p_user_id AND i.question_id = p_question_id AND i.status = 'active' AND i.due_on <= v_today FOR UPDATE;
        v_due := FOUND;
        IF NOT v_premium THEN
            IF s.learning_kind = 'topic'
               OR (s.learning_kind = 'retry' AND NOT v_due AND NOT public.learning_was_answered(p_user_id, p_question_id)) THEN
                IF NOT public.learning_charge(p_user_id, 'practice', public.learning_setting('practice_free_daily')) THEN RAISE EXCEPTION 'practice_limit'; END IF;
            ELSIF v_due AND s.learning_kind = 'daily' THEN
                PERFORM public.learning_charge(p_user_id, 'review', NULL);
            ELSIF v_due THEN
                v_advance := public.learning_charge(p_user_id, 'review', public.learning_setting('review_free_daily'));
                IF NOT v_advance AND s.learning_kind = 'review' THEN RAISE EXCEPTION 'review_limit'; END IF;
            END IF;
        END IF;

        v_correct := coalesce(public.practice_answer_is_correct(q, v_answer), false);
        UPDATE public.session_questions SET attempt_count = 1, is_answered = true, answered_at = now(),
            time_spent_ms = CASE WHEN p_time_ms BETWEEN 0 AND 3600000 THEN p_time_ms END
        WHERE id = sq.id;
        INSERT INTO public.attempts (user_id, test_id, question_id, session_id, user_answer, is_correct, points_earned)
        VALUES (p_user_id, q.test_id, p_question_id, s.id, v_answer, v_correct, CASE WHEN v_correct THEN coalesce(q.points, 0) ELSE 0 END);
        v_review := public.learning_apply_review(p_user_id, p_question_id, s.id, v_correct, v_today, v_advance);
        IF NOT EXISTS (SELECT 1 FROM public.session_questions x WHERE x.session_id = s.id AND NOT x.is_answered) THEN
            s.status := public.learning_close_session(s.id);
        END IF;
    END IF;

    SELECT count(*) FILTER (WHERE x.is_answered) INTO v_answered FROM public.session_questions x WHERE x.session_id = s.id;
    SELECT count(DISTINCT a.question_id) FILTER (WHERE a.is_correct) INTO v_right FROM public.attempts a WHERE a.session_id = s.id;
    RETURN jsonb_build_object('isCorrect', v_correct, 'repeated', v_repeat, 'review', v_review, 'status', s.status,
                              'progress', jsonb_build_object('answered', v_answered, 'total', cardinality(s.question_ids), 'correct', v_right),
                              'usage', public.learning_usage_json(p_user_id))
           || public.learning_answer_json(q);
END;
$$;

-- ------------------------------------------------------------------------------
-- 6. The older practice path
-- ------------------------------------------------------------------------------
-- As in 013, and: it does not grade the sessions above, and a question the student was never
-- given before counts towards the free practice allowance (otherwise calling this function
-- directly would be unlimited practice). Retrying mistakes stays free.
CREATE OR REPLACE FUNCTION public.check_practice_answer(
    p_session_id uuid, p_question_id uuid, p_user_answer text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_max_attempts CONSTANT integer := 3;
    v_uid uuid := auth.uid();
    v_sq public.session_questions%ROWTYPE;
    v_q public.questions%ROWTYPE;
    v_answer text := btrim(coalesce(p_user_answer, ''));
    v_is_correct boolean := false;
    v_finished boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Invalid or expired or unauthorized session';
    END IF;

    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND is_suspended) THEN
        RAISE EXCEPTION 'Account suspended';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.test_sessions ts
        WHERE ts.id = p_session_id AND ts.user_id = v_uid
          AND ts.session_type = 'practice' AND ts.status = 'in_progress' AND ts.learning_kind IS NULL
    ) THEN
        RAISE EXCEPTION 'Invalid or expired or unauthorized session';
    END IF;

    IF v_answer = '' OR length(v_answer) > 2000 THEN
        RAISE EXCEPTION 'Answer is required';
    END IF;

    SELECT * INTO v_sq FROM public.session_questions
    WHERE session_id = p_session_id AND question_id = p_question_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found in this session';
    END IF;

    IF v_sq.is_answered THEN
        RAISE EXCEPTION 'Question already answered';
    END IF;

    IF v_sq.attempt_count >= v_max_attempts THEN
        RAISE EXCEPTION 'Maximum attempts reached for this question';
    END IF;

    IF v_sq.version_id IS NOT NULL THEN
        SELECT r.* INTO v_q FROM public.question_versions v,
            LATERAL jsonb_populate_record(NULL::public.questions, v.content) r WHERE v.id = v_sq.version_id;
    ELSE
        SELECT * INTO v_q FROM public.questions WHERE id = p_question_id;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found';
    END IF;

    IF public.answer_key_locked_for(v_uid, v_q.test_id) THEN
        RAISE EXCEPTION 'Question is locked until its exam is over';
    END IF;

    IF v_q.question_type = 'essay' THEN
        RAISE EXCEPTION 'This question type cannot be checked in practice';
    END IF;

    IF NOT public.learning_is_premium(v_uid)
       AND NOT public.learning_was_answered(v_uid, p_question_id)
       AND NOT public.learning_charge(v_uid, 'practice', public.learning_setting('practice_free_daily')) THEN
        RAISE EXCEPTION 'practice_limit';
    END IF;

    v_is_correct := coalesce(public.practice_answer_is_correct(v_q, v_answer), false);
    v_finished := v_is_correct OR (v_sq.attempt_count + 1 >= v_max_attempts);

    UPDATE public.session_questions
    SET attempt_count = v_sq.attempt_count + 1,
        is_answered = v_finished,
        answered_at = CASE WHEN v_finished THEN now() ELSE answered_at END
    WHERE id = v_sq.id;

    INSERT INTO public.attempts (user_id, test_id, question_id, session_id, user_answer, is_correct, points_earned)
    VALUES (v_uid, v_q.test_id, p_question_id, p_session_id, v_answer, v_is_correct, CASE WHEN v_is_correct THEN v_q.points ELSE 0 END);

    RETURN jsonb_build_object(
        'isCorrect', v_is_correct,
        'correctOptionIndex', CASE WHEN v_q.question_type IN ('mcq', 'matching', 'true_false')
                                   THEN public.question_correct_index(v_q) ELSE v_q.correct_option_index END,
        'correctAnswer', v_q.correct_answer_text,
        'explanation_uz', v_q.explanation_uz,
        'explanation_ru', v_q.explanation_ru,
        'attemptsLeft', GREATEST(v_max_attempts - (v_sq.attempt_count + 1), 0)
    );
END;
$$;

-- ------------------------------------------------------------------------------
-- 7. Mistakes and bookmarks: question content without the key
-- ------------------------------------------------------------------------------
-- p_filter: status due | upcoming | mastered | all, examSystem, subjects [], subject, topic, limit, offset. Counts are of
-- all the student's items, whatever the filter. available: can be practised now.
CREATE OR REPLACE FUNCTION public.learning_reviews(p_user_id uuid, p_filter jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    WITH tests AS MATERIALIZED (
        SELECT mt.id, mt.title, public.answer_key_locked_for(p_user_id, mt.id) AS locked FROM public.mock_tests mt
        WHERE mt.id IN (SELECT l.test_id FROM public.review_items i JOIN public.learning_questions l ON l.id = i.question_id WHERE i.user_id = p_user_id)
    ), items AS MATERIALIZED (
        SELECT i.*, l.subject, l.topic, l.topic_label, l.subtopic, k.title AS test_title, l.exam_system, l.question_type,
               l.served AND NOT k.locked AS available, k.locked,
               CASE WHEN i.status = 'mastered' THEN 'mastered' WHEN i.due_on <= public.learning_today() THEN 'due' ELSE 'upcoming' END AS state
        FROM public.review_items i JOIN public.learning_questions l ON l.id = i.question_id JOIN tests k ON k.id = l.test_id
        WHERE i.user_id = p_user_id
    ), page AS (
        SELECT * FROM items x
        WHERE (coalesce(p_filter->>'status', 'all') = 'all' OR x.state = p_filter->>'status')
          AND (p_filter->>'examSystem' IS NULL OR x.exam_system = p_filter->>'examSystem')
          AND (jsonb_array_length(coalesce(p_filter->'subjects', '[]')) = 0 OR p_filter->'subjects' ? x.subject)
          AND (p_filter->>'subject' IS NULL OR x.subject = p_filter->>'subject')
          AND (p_filter->>'topic' IS NULL OR x.topic = p_filter->>'topic')
          AND (NOT coalesce((p_filter->>'availableOnly')::boolean, false) OR x.available)
        ORDER BY (x.state = 'mastered'), x.due_on, x.wrong_count DESC, x.mastered_on DESC, x.question_id
        LIMIT least(coalesce((p_filter->>'limit')::int, 50), 500) OFFSET greatest(coalesce((p_filter->>'offset')::int, 0), 0)
    )
    SELECT jsonb_build_object(
        'counts', (SELECT jsonb_build_object('due', count(*) FILTER (WHERE state = 'due' AND available), 'upcoming', count(*) FILTER (WHERE state = 'upcoming'),
                                             'mastered', count(*) FILTER (WHERE state = 'mastered'), 'repeated', count(*) FILTER (WHERE wrong_count > 1), 'total', count(*),
                                             'nextDueOn', min(due_on) FILTER (WHERE state = 'upcoming')) FROM items),
        'reviewedToday', (SELECT count(*) FROM public.review_log g WHERE g.user_id = p_user_id AND g.day = public.learning_today() AND g.result IN ('advanced', 'mastered', 'reset')),
        'topics', coalesce((SELECT jsonb_agg(jsonb_build_object('subject', t.subject, 'topic', t.topic, 'label', t.label, 'count', t.n, 'due', t.due) ORDER BY t.n DESC)
                   FROM (SELECT subject, topic, mode() WITHIN GROUP (ORDER BY topic_label) AS label, count(*) AS n, count(*) FILTER (WHERE state = 'due' AND available) AS due
                         FROM items GROUP BY 1, 2) t), '[]'::jsonb),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
                       'questionId', x.question_id, 'state', x.state, 'stage', x.stage, 'dueOn', x.due_on, 'wrongCount', x.wrong_count, 'reviewCount', x.review_count,
                       'firstWrongOn', x.first_wrong_on, 'lastWrongOn', x.last_wrong_on, 'lastReviewedOn', x.last_reviewed_on, 'masteredOn', x.mastered_on,
                       'subject', x.subject, 'topic', x.topic, 'topicLabel', x.topic_label, 'subtopic', x.subtopic, 'testTitle', x.test_title,
                       'questionType', x.question_type, 'available', x.available, 'locked', x.locked,
                       'text', CASE WHEN NOT x.locked THEN q.text END, 'imageUrl', CASE WHEN NOT x.locked THEN q.image_url END,
                       'history', (SELECT jsonb_agg(jsonb_build_object('day', g.day, 'result', g.result, 'stage', g.stage) ORDER BY g.id)
                                   FROM (SELECT * FROM public.review_log g WHERE g.user_id = p_user_id AND g.question_id = x.question_id ORDER BY g.id DESC LIMIT 12) g))
                       ORDER BY (x.state = 'mastered'), x.due_on, x.wrong_count DESC, x.mastered_on DESC, x.question_id)
                   FROM page x JOIN public.questions q ON q.id = x.question_id), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.learning_bookmarks(p_user_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
        'questionId', b.question_id, 'note', b.note_text, 'createdAt', b.created_at, 'subject', l.subject, 'topic', l.topic, 'topicLabel', l.topic_label,
        'testTitle', k.title, 'questionType', l.question_type, 'locked', k.locked, 'available', NOT k.locked AND l.served,
        'text', CASE WHEN NOT k.locked THEN q.text END, 'imageUrl', CASE WHEN NOT k.locked THEN q.image_url END) ORDER BY b.created_at DESC), '[]'::jsonb)
    FROM public.bookmarks b JOIN public.questions q ON q.id = b.question_id JOIN public.learning_questions l ON l.id = b.question_id
    CROSS JOIN LATERAL (SELECT mt.title, public.answer_key_locked_for(p_user_id, mt.id) AS locked FROM public.mock_tests mt WHERE mt.id = q.test_id) k
    WHERE b.user_id = p_user_id
$$;

-- ------------------------------------------------------------------------------
-- 8. Statistics: facts only, the API does the arithmetic
-- ------------------------------------------------------------------------------
-- The definition used by every topic figure: the first answer to each distinct question in the
-- window (no essays, no unanswered questions).
CREATE OR REPLACE FUNCTION public.learning_first_answers(p_user_id uuid, p_since timestamptz)
RETURNS TABLE (question_id uuid, is_correct boolean, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT DISTINCT ON (a.question_id) a.question_id, a.is_correct, a.created_at
    FROM public.attempts a JOIN public.questions q ON q.id = a.question_id
    WHERE a.user_id = p_user_id AND a.created_at >= p_since AND btrim(coalesce(a.user_answer, '')) <> '' AND q.question_type <> 'essay'
    ORDER BY a.question_id, a.created_at, a.id
$$;

-- topic NULL: questions without a usable topic.
CREATE OR REPLACE FUNCTION public.learning_topic_stats(p_user_id uuid, p_since timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object('examSystem', t.exam_system, 'subject', t.subject, 'topic', t.topic, 'label', t.label,
                                                 'total', t.n, 'correct', t.c, 'lastAt', t.last)), '[]'::jsonb)
    FROM (SELECT l.exam_system, l.subject, l.topic, mode() WITHIN GROUP (ORDER BY l.topic_label) AS label,
                 count(*) AS n, count(*) FILTER (WHERE f.is_correct) AS c, max(f.created_at) AS last
          FROM public.learning_first_answers(p_user_id, p_since) f JOIN public.learning_questions l ON l.id = f.question_id
          WHERE l.subject IS NOT NULL GROUP BY 1, 2, 3) t
$$;

-- Every answer of the window, for the analytics page. Arrays, because there can be thousands:
-- [questionId, sessionId, 'exam'|'practice', examSystem, subject, topic, label, subtopic, block, points,
--  correct 0/1, answered 0/1, epoch seconds, ms or null]
-- ms is null when the time is not reliable: a paper on a PDF, or not measured.
CREATE OR REPLACE FUNCTION public.learning_facts(p_user_id uuid, p_since timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_array(
        x.question_id, x.session_id, x.source, x.exam_system, x.subject, x.topic, x.topic_label, x.subtopic, x.block, x.points,
        x.ok, x.answered, x.at, x.ms) ORDER BY x.at), '[]'::jsonb)
    FROM (
        SELECT a.question_id, a.session_id, CASE WHEN s.session_type = 'exam' THEN 'exam' ELSE 'practice' END AS source,
               l.exam_system, l.subject, l.topic, l.topic_label, l.subtopic, l.block, l.points,
               a.is_correct::int AS ok, (btrim(coalesce(a.user_answer, '')) <> '')::int AS answered, extract(epoch FROM a.created_at)::bigint AS at,
               CASE WHEN s.session_type = 'exam' THEN CASE WHEN p.pdf_ref IS NULL OR btrim(p.pdf_ref) = '' THEN e.time_spent_ms END ELSE sq.time_spent_ms END AS ms
        FROM public.attempts a
        JOIN public.learning_questions l ON l.id = a.question_id AND l.question_type <> 'essay'
        LEFT JOIN public.test_sessions s ON s.id = a.session_id
        LEFT JOIN public.exam_papers p ON p.session_id = a.session_id
        LEFT JOIN public.exam_session_answers e ON e.session_id = a.session_id AND e.question_id = a.question_id
        LEFT JOIN public.session_questions sq ON sq.session_id = a.session_id AND sq.question_id = a.question_id
        WHERE a.user_id = p_user_id AND a.created_at >= p_since
        ORDER BY a.created_at DESC LIMIT 20000) x
$$;

-- ------------------------------------------------------------------------------
-- 9. Goals and study plan
-- ------------------------------------------------------------------------------
-- Values are validated by the API (validateGoal in shared/learning.js). Keys that are absent stay as they are.
CREATE OR REPLACE FUNCTION public.learning_save_goals(p_user_id uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_new text := p->>'status';
BEGIN
    INSERT INTO public.learning_goals (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
    UPDATE public.learning_goals g SET
        exam_system = CASE WHEN p ? 'examSystem' THEN p->>'examSystem' ELSE g.exam_system END,
        subjects = CASE WHEN p ? 'subjects' THEN ARRAY(SELECT jsonb_array_elements_text(p->'subjects')) ELSE g.subjects END,
        exam_date_kind = coalesce(p->>'examDateKind', g.exam_date_kind),
        exam_period = CASE WHEN p ? 'examPeriod' THEN p->>'examPeriod' ELSE g.exam_period END,
        current_level = CASE WHEN p ? 'currentLevel' THEN (p->>'currentLevel')::numeric ELSE g.current_level END,
        minutes_per_day = CASE WHEN p ? 'minutesPerDay' THEN (p->>'minutesPerDay')::int ELSE g.minutes_per_day END,
        study_days = CASE WHEN p ? 'studyDays' THEN ARRAY(SELECT x::smallint FROM jsonb_array_elements_text(p->'studyDays') x ORDER BY 1) ELSE g.study_days END,
        -- Skipping never undoes a finished setup.
        status = CASE WHEN v_new = 'skipped' AND g.status = 'completed' THEN g.status ELSE coalesce(v_new, g.status) END,
        completed_at = CASE WHEN v_new = 'completed' THEN coalesce(g.completed_at, now()) ELSE g.completed_at END,
        updated_at = now()
    WHERE g.user_id = p_user_id;
    UPDATE public.profiles SET
        target_score = CASE WHEN p ? 'targetScore' THEN p->>'targetScore' ELSE target_score END,
        exam_date = CASE WHEN p ? 'examDate' THEN (p->>'examDate')::date ELSE exam_date END,
        updated_at = now()
    WHERE id = p_user_id AND (p ? 'targetScore' OR p ? 'examDate');
END;
$$;

-- Replaces the tasks still to do from p_from on. Finished, missed and skipped tasks stay. NULL:
-- another request changed the plan first (read it again); otherwise the new version.
CREATE OR REPLACE FUNCTION public.learning_save_plan(
    p_user_id uuid, p_expected_version integer, p_from date, p_tasks jsonb, p_inputs jsonb, p_focus jsonb, p_reason text
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
    INSERT INTO public.study_plans (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
    SELECT version INTO v FROM public.study_plans WHERE user_id = p_user_id FOR UPDATE;
    IF v <> p_expected_version THEN RETURN NULL; END IF;
    UPDATE public.study_plan_tasks SET status = 'missed' WHERE user_id = p_user_id AND status = 'pending' AND day < public.learning_today();
    DELETE FROM public.study_plan_tasks WHERE user_id = p_user_id AND status = 'pending' AND day >= p_from;
    INSERT INTO public.study_plan_tasks (user_id, day, position, kind, subject, topic, minutes, question_count, payload)
    SELECT p_user_id, t.day, coalesce(t.position, 0), t.kind, t.subject, t.topic, t.minutes, t."questionCount", coalesce(t.payload, '{}'::jsonb)
    FROM jsonb_to_recordset(p_tasks) AS t(day date, position smallint, kind text, subject text, topic text, minutes integer, "questionCount" integer, payload jsonb);
    UPDATE public.study_plans SET version = v + 1, inputs = p_inputs, focus = coalesce(p_focus, focus), last_reason = p_reason, generated_at = now(), updated_at = now()
    WHERE user_id = p_user_id;
    RETURN v + 1;
END;
$$;

-- ------------------------------------------------------------------------------
-- 10. AI explanations
-- ------------------------------------------------------------------------------
-- Before a provider is called. status: 'ready' (content; from the cache or asked before),
-- 'claimed' (call the provider, then finish), 'pending' (the same request is running), 'limit'.
-- Asking for the same explanation again is free. A failed request is never counted.
CREATE OR REPLACE FUNCTION public.ai_explanation_claim(
    p_user_id uuid, p_question_id uuid, p_session_id uuid, p_cache_key text, p_mode text, p_lang text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_content jsonb; v_id uuid; v_status text; v_used integer; v_limit integer;
    v_premium boolean := public.learning_is_premium(p_user_id);
    v_today date := public.learning_today();
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('ai:' || p_user_id::text, 14));
    -- A request whose server went away does not block or cost anything.
    UPDATE public.ai_explanation_requests SET status = 'failed', error_code = 'lost', finished_at = now()
    WHERE user_id = p_user_id AND status = 'pending' AND created_at < now() - interval '2 minutes';
    SELECT content INTO v_content FROM public.ai_explanations WHERE cache_key = p_cache_key;
    SELECT id, status INTO v_id, v_status FROM public.ai_explanation_requests WHERE user_id = p_user_id AND cache_key = p_cache_key AND status <> 'failed';
    IF v_status = 'pending' THEN RETURN jsonb_build_object('status', 'pending'); END IF;
    IF v_status = 'done' AND v_content IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'ready', 'content', v_content, 'allowance', public.ai_explanation_allowance(p_user_id));
    END IF;
    IF v_status IS NULL THEN
        v_limit := public.learning_setting(CASE WHEN v_premium THEN 'ai_premium_daily' ELSE 'ai_free_total' END);
        SELECT count(*) INTO v_used FROM public.ai_explanation_requests
        WHERE user_id = p_user_id AND status <> 'failed' AND (NOT v_premium OR day = v_today);
        IF v_used >= v_limit THEN
            RETURN jsonb_build_object('status', 'limit', 'allowance', public.ai_explanation_allowance(p_user_id));
        END IF;
        INSERT INTO public.ai_explanation_requests (user_id, question_id, session_id, cache_key, mode, lang, day, status, from_cache, finished_at)
        VALUES (p_user_id, p_question_id, p_session_id, p_cache_key, p_mode, p_lang, v_today,
                CASE WHEN v_content IS NULL THEN 'pending' ELSE 'done' END, v_content IS NOT NULL, CASE WHEN v_content IS NOT NULL THEN now() END)
        RETURNING id INTO v_id;
    ELSE
        -- Paid for before, but the stored text is gone: make it again.
        UPDATE public.ai_explanation_requests SET status = 'pending', created_at = now() WHERE id = v_id;
    END IF;
    IF v_content IS NOT NULL THEN
        RETURN jsonb_build_object('status', 'ready', 'content', v_content, 'allowance', public.ai_explanation_allowance(p_user_id));
    END IF;
    RETURN jsonb_build_object('status', 'claimed', 'requestId', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.ai_explanation_allowance(p_user_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT jsonb_build_object('premium', x.premium, 'used', x.used, 'limit', x.lim, 'remaining', greatest(x.lim - x.used, 0), 'period', CASE WHEN x.premium THEN 'day' ELSE 'account' END)
    FROM (SELECT p.premium, public.learning_setting(CASE WHEN p.premium THEN 'ai_premium_daily' ELSE 'ai_free_total' END) AS lim,
                 (SELECT count(*) FROM public.ai_explanation_requests r WHERE r.user_id = p_user_id AND r.status <> 'failed'
                    -- One cut off half-way is given back (ai_explanation_claim does it on the next request).
                    AND NOT (r.status = 'pending' AND r.created_at < now() - interval '2 minutes')
                    AND (NOT p.premium OR r.day = public.learning_today())) AS used
          FROM (SELECT public.learning_is_premium(p_user_id) AS premium) p) x
$$;

-- p_content NULL: the request failed.
CREATE OR REPLACE FUNCTION public.ai_explanation_finish(
    p_request_id uuid, p_content jsonb, p_model text, p_error text, p_input_tokens integer, p_output_tokens integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.ai_explanation_requests%ROWTYPE;
BEGIN
    UPDATE public.ai_explanation_requests SET status = CASE WHEN p_content IS NULL THEN 'failed' ELSE 'done' END, error_code = left(p_error, 60),
        input_tokens = p_input_tokens, output_tokens = p_output_tokens, finished_at = now()
    WHERE id = p_request_id AND status = 'pending' RETURNING * INTO r;
    IF r.id IS NOT NULL AND p_content IS NOT NULL THEN
        INSERT INTO public.ai_explanations (cache_key, question_id, mode, lang, content, model)
        VALUES (r.cache_key, r.question_id, r.mode, r.lang, p_content, p_model) ON CONFLICT (cache_key) DO NOTHING;
    END IF;
    RETURN CASE WHEN r.id IS NOT NULL THEN public.ai_explanation_allowance(r.user_id) END;
END;
$$;

-- ------------------------------------------------------------------------------
-- 11. Grants
-- ------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'learning_today()', 'learning_setting(text)', 'learning_is_premium(uuid)', 'learning_text_key(text)', 'learning_subject_key(text)', 'learning_topic_key(text, text)',
        'learning_index_questions(uuid[])', 'learning_mark_tests(uuid[])', 'learning_index_changed()', 'learning_was_served(uuid, uuid)', 'learning_was_answered(uuid, uuid)', 'learning_can_practise(uuid, uuid)', 'learning_review_days(integer)',
        'learning_apply_review(uuid, uuid, uuid, boolean, date, boolean)', 'attempts_to_reviews()', 'learning_answer_json(public.questions)',
        'learning_charge(uuid, text, integer)', 'learning_close_session(uuid)', 'learning_first_answers(uuid, timestamptz)',
        'learning_catalog(boolean)', 'learning_pool(uuid, jsonb)', 'learning_start_session(uuid, text, uuid[], jsonb)', 'learning_session(uuid, uuid)',
        'learning_usage_json(uuid)', 'learning_finish_session(uuid, uuid)', 'learning_submit_answer(uuid, uuid, uuid, text, integer)',
        'learning_reviews(uuid, jsonb)', 'learning_bookmarks(uuid)', 'learning_topic_stats(uuid, timestamptz)', 'learning_facts(uuid, timestamptz)',
        'learning_save_goals(uuid, jsonb)', 'learning_save_plan(uuid, integer, date, jsonb, jsonb, jsonb, text)',
        'ai_explanation_claim(uuid, uuid, uuid, text, text, text)', 'ai_explanation_allowance(uuid)', 'ai_explanation_finish(uuid, jsonb, text, text, integer, integer)',
        'check_practice_answer(uuid, uuid, text)'
    ] LOOP
        EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    END LOOP;
    -- For the API. The rest are only called by these (service_role has EXECUTE by default on Supabase).
    FOREACH f IN ARRAY ARRAY[
        'learning_setting(text)', 'learning_is_premium(uuid)', 'learning_text_key(text)', 'learning_topic_key(text, text)',
        'learning_index_questions(uuid[])', 'learning_mark_tests(uuid[])', 'learning_index_changed()', 'learning_was_served(uuid, uuid)', 'learning_was_answered(uuid, uuid)', 'learning_can_practise(uuid, uuid)', 'learning_review_days(integer)',
        'learning_apply_review(uuid, uuid, uuid, boolean, date, boolean)', 'attempts_to_reviews()', 'learning_answer_json(public.questions)',
        'learning_charge(uuid, text, integer)', 'learning_close_session(uuid)', 'learning_first_answers(uuid, timestamptz)'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM service_role', f);
    END LOOP;
    FOREACH f IN ARRAY ARRAY[
        'learning_today()', 'learning_subject_key(text)', 'learning_catalog(boolean)', 'learning_pool(uuid, jsonb)', 'learning_start_session(uuid, text, uuid[], jsonb)',
        'learning_session(uuid, uuid)', 'learning_usage_json(uuid)', 'learning_finish_session(uuid, uuid)', 'learning_submit_answer(uuid, uuid, uuid, text, integer)',
        'learning_reviews(uuid, jsonb)', 'learning_bookmarks(uuid)', 'learning_topic_stats(uuid, timestamptz)', 'learning_facts(uuid, timestamptz)',
        'learning_save_goals(uuid, jsonb)', 'learning_save_plan(uuid, integer, date, jsonb, jsonb, jsonb, text)',
        'ai_explanation_claim(uuid, uuid, uuid, text, text, text)', 'ai_explanation_allowance(uuid)', 'ai_explanation_finish(uuid, jsonb, text, text, integer, integer)'
    ] LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
    END LOOP;
    GRANT EXECUTE ON FUNCTION public.check_practice_answer(uuid, uuid, text) TO authenticated;
END $$;

COMMIT;
