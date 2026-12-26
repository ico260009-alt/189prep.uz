// Pure helpers behind ProfileView's save button (kept outside the component so they can
// be unit-tested without a browser).

// Arguments for the update_my_profile() RPC (supabase/migrations/001_full_schema.sql). A field
// that is left out becomes NULL, which the RPC reads as "keep the saved value": the target score
// and exam date are changed with the study goal (learning_save_goals) and not sent from here.
export function buildProfileRpcArgs(formData) {
  const cleanPhone = formData.phone ? formData.phone.replace(/[\s-]/g, '') : null;
  const finalPhone = (cleanPhone === '+' || cleanPhone === '') ? null : cleanPhone;
  return {
    p_full_name: formData.fullName?.trim() || null,
    p_phone: finalPhone,
    p_target_score: formData.targetScore?.trim() || null,
    p_target_university: formData.targetUniversity?.trim() || null,
    p_exam_date: formData.examDate || null,
  };
}

// The fields App keeps on `user` that a profile save can change, taken from the row the
// RPC returns (falling back to what was submitted).
export function profileFieldsFromSave(savedRow, args) {
  const row = savedRow && typeof savedRow === 'object' && !Array.isArray(savedRow) ? savedRow : {};
  return {
    full_name: row.full_name ?? args.p_full_name,
    phone: row.phone ?? args.p_phone,
    target_score: row.target_score ?? args.p_target_score,
    target_university: row.target_university ?? args.p_target_university,
    exam_date: row.exam_date ?? args.p_exam_date,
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
