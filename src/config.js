const { loadEnvFile } = require('node:process');
try { loadEnvFile(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const production = process.env.NODE_ENV === 'production';
const emailMode = process.env.EMAIL_ENABLED;
if (emailMode !== undefined && !['0', '1'].includes(emailMode)) throw new Error('EMAIL_ENABLED debe ser 0 o 1.');
const port = Number(process.env.PORT || 3000);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('PORT debe estar entre 1 y 65535.');
const baseUrl = new URL(process.env.APP_URL || 'http://localhost:' + port);
if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.href !== baseUrl.origin + '/' ||
    (production && (!process.env.APP_URL || baseUrl.protocol !== 'https:'))) {
  throw new Error('APP_URL debe ser el origen público del portal, con HTTPS en producción.');
}
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i;
const validEmail = (email) => typeof email === 'string' && email.length <= 254 && emailPattern.test(email);
const contact = (process.env.CONTACT_EMAIL || '').trim();
if ((contact || (production && emailMode !== '0')) && !validEmail(contact)) throw new Error('Configure CONTACT_EMAIL con el correo público de contacto.');
if (process.env.APP_DOMAIN && process.env.APP_DOMAIN !== baseUrl.host) throw new Error('APP_DOMAIN debe coincidir con el dominio de APP_URL.');
const configuredPreparation = process.env.RENTAL_PREPARATION_DAYS;
if (configuredPreparation !== undefined && (!/^\d+$/.test(configuredPreparation) || !Number.isSafeInteger(Number(configuredPreparation)))) {
  throw new Error('RENTAL_PREPARATION_DAYS debe ser un número entero de días.');
}
const preparationDays = Number(configuredPreparation || 0);
module.exports = { production, port, origin: baseUrl.origin, contact, validEmail, emailMode, preparationDays };
