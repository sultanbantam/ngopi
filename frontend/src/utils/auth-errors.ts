import { translateKey, type SupportedLocale } from '../../locales';

type ApiErrorDetail = { field?: string; message?: string };

export const explainAuthError = (
  error: any,
  action: 'login' | 'register',
  lang: SupportedLocale = 'id'
) => {
  const status = error?.response?.status;
  const data = error?.response?.data;
  const details = Array.isArray(data?.details) ? (data.details as ApiErrorDetail[]) : [];
  const firstField = details[0]?.field;
  const rawMessage = String(details[0]?.message || data?.error || '').toLowerCase();

  if (!error?.response) {
    return translateKey(lang, 'errors.network');
  }
  if (status === 429) {
    return translateKey(lang, 'errors.rateLimit');
  }
  if (status >= 500) {
    return translateKey(lang, 'errors.serverError');
  }
  if (action === 'login' && status === 401) {
    return translateKey(lang, 'errors.invalidCredentials');
  }
  if (action === 'register' && status === 409) {
    return translateKey(lang, 'errors.usernameTaken');
  }
  if (firstField === 'mfa_code' || rawMessage.includes('mfa')) {
    return translateKey(lang, 'errors.invalidMfa');
  }
  if (firstField === 'password' || rawMessage.includes('password')) {
    return translateKey(
      lang,
      action === 'register' ? 'errors.invalidPasswordRegister' : 'errors.passwordRequired'
    );
  }
  if (firstField === 'username' || rawMessage.includes('username')) {
    return translateKey(lang, 'errors.invalidUsername');
  }
  if (firstField === 'display_name' || rawMessage.includes('display_name')) {
    return translateKey(lang, 'errors.invalidDisplayName');
  }
  if (firstField === 'public_key' || rawMessage.includes('public_key')) {
    return translateKey(lang, 'errors.publicKeyFailed');
  }

  return translateKey(lang, action === 'login' ? 'errors.loginFailed' : 'errors.registerFailed');
};
