// Pure helpers behind ProfileView's save button (kept outside the component so they can
// be unit-tested without a browser).

import { fromExamInput } from './examDate.js';

// Arguments for the update_my_profile() RPC (supabase/migrations/001_full_schema.sql).
export function buildProfileRpcArgs(formData) {
  const cleanPhone = formData.phone ? formData.phone.replace(/[\s()-]/g, '') : null;
  const finalPhone = (cleanPhone === '+' || cleanPhone === '') ? null : cleanPhone;
  return {
    p_full_name: formData.fullName?.trim() || null,
    p_phone: finalPhone,
    p_target_score: formData.targetScore?.trim() || null,
    p_target_university: formData.targetUniversity?.trim() || null,
    p_exam_date: fromExamInput(formData.examDate).date,
  };
}

// Saves the form. save_my_profile (migration 014) also clears emptied fields and keeps the
// exam time; a database without it gets the older function.
export async function saveProfile(supabase, formData) {
  const args = buildProfileRpcArgs(formData);
  const full = await supabase.rpc('save_my_profile', { ...args, p_exam_time: fromExamInput(formData.examDate).time });
  const res = full.error?.code === 'PGRST202' ? await supabase.rpc('update_my_profile', args) : full;
  if (res.error) throw res.error;
  return profileFieldsFromSave(res.data, args);
}

// The fields App keeps on `user` that a profile save can change, taken from the row the
// RPC returns (falling back to what was submitted).
export function profileFieldsFromSave(savedRow, args) {
  const row = savedRow && typeof savedRow === 'object' && !Array.isArray(savedRow) ? savedRow : {};
  return {
    full_name: row.full_name ?? args.p_full_name,
    phone: 'phone' in row ? row.phone : args.p_phone,
    target_score: row.target_score ?? args.p_target_score,
    target_university: 'target_university' in row ? row.target_university : args.p_target_university,
    exam_date: 'exam_date' in row ? row.exam_date : args.p_exam_date,
  };
}

// User-facing message for a failed save.
export function describeProfileSaveError(error, lang) {
  const uz = lang !== 'ru';
  const msg = (error && error.message) || '';
  if (/Invalid phone number format/i.test(msg)) {
    return uz
      ? "Telefon raqam formati noto'g'ri. Masalan: +998901234567"
      : 'Неверный формат номера телефона. Например: +998901234567';
  }
  if (/Profile not found/i.test(msg)) {
    return uz ? 'Profil topilmadi. Qayta kiring.' : 'Профиль не найден. Войдите снова.';
  }
  return uz
    ? `Xatolik yuz berdi: ${msg || "Iltimos qayta urinib ko'ring"}`
    : `Произошла ошибка: ${msg || 'Попробуйте ещё раз'}`;
}
