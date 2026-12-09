import type { RoleCode } from '../types/sipar.ts';
import {
  acquireGmailSendAccessToken,
  auth,
  clearGmailAccessToken,
} from './firebase.ts';

export interface StaffInviteEmailPayload {
  recipientEmail: string;
  fullName: string;
  username: string;
  nip: string;
  jabatan: string;
  unitKerja: string;
  roleCode: RoleCode;
  officeName: string;
  senderName: string;
  appUrl: string;
}

export function getRoleDisplayLabel(roleCode: RoleCode): string {
  switch (roleCode) {
    case 'ADMIN_KANTOR':
      return 'Admin Kantor';
    case 'PETUGAS_ARSIP':
      return 'Petugas Arsip';
    case 'USER_PEMINJAM':
    default:
      return 'User Peminjam';
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function encodeBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function encodeBase64UrlUtf8(input: string): string {
  return encodeBase64Utf8(input)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function encodeMimeHeaderUtf8(text: string): string {
  return `=?UTF-8?B?${encodeBase64Utf8(text)}?=`;
}

export function buildInviteShareText(payload: StaffInviteEmailPayload): string {
  const roleLabel = getRoleDisplayLabel(payload.roleCode);
  return [
    `Undangan Akses Sistem ARSIP MANIS — ${payload.officeName}`,
    '',
    `Yth. ${payload.fullName},`,
    `Akun Google Anda telah didaftarkan oleh ${payload.senderName} untuk mengakses aplikasi ARSIP MANIS (Manajemen Arsip Indramayu Sinergis).`,
    '',
    `Email Google Terdaftar : ${payload.recipientEmail}`,
    `Username               : @${payload.username}`,
    `NIP                    : ${payload.nip}`,
    `Jabatan / Unit Kerja   : ${payload.jabatan} — ${payload.unitKerja}`,
    `Hak Akses (Role)       : ${roleLabel}`,
    '',
    `Tautan Aplikasi: ${payload.appUrl}`,
    `Petunjuk: Buka tautan di atas, klik tombol "Masuk dengan Google", lalu pilih akun ${payload.recipientEmail}.`,
  ].join('\n');
}

function buildRawInviteMimeMessage(payload: StaffInviteEmailPayload): string {
  const roleLabel = getRoleDisplayLabel(payload.roleCode);
  const subject = `Undangan Akses ARSIP MANIS — ${payload.officeName}`;

  const htmlBody = `<!DOCTYPE html>
<html lang="id">
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background-color:#F3F6F6;font-family:Arial,Helvetica,sans-serif;color:#344454;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F3F6F6;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#FFFFFF;border:1px solid #E1E8E8;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background-color:#2B4358;padding:22px 26px;border-bottom:3px solid #3B8290;">
              <div style="font-size:18px;font-weight:bold;color:#FFFFFF;letter-spacing:0.3px;">ARSIP MANIS</div>
              <div style="font-size:12px;color:#CBE0EE;margin-top:4px;">Manajemen Arsip Indramayu Sinergis · ${escapeHtml(payload.officeName)}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:26px;">
              <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#2B4358;">
                Yth. <strong>${escapeHtml(payload.fullName)}</strong>,
              </p>
              <p style="margin:0 0 18px 0;font-size:13.5px;line-height:1.6;color:#344454;">
                Admin Kantor (<strong>${escapeHtml(payload.senderName)}</strong>) telah mendaftarkan akses Google Anda ke sistem pengelolaan dan peminjaman arsip pertanahan <strong>ARSIP MANIS</strong>.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F3F6F6;border:1px solid #E1E8E8;border-radius:10px;margin-bottom:20px;">
                <tr>
                  <td style="padding:14px 16px;font-size:12.5px;line-height:1.7;">
                    <div><span style="color:#77858D;">Email Google Terdaftar:</span> <strong style="color:#2B4358;">${escapeHtml(payload.recipientEmail)}</strong></div>
                    <div><span style="color:#77858D;">Username / NIP:</span> <strong style="color:#2B4358;">@${escapeHtml(payload.username)} · NIP ${escapeHtml(payload.nip)}</strong></div>
                    <div><span style="color:#77858D;">Jabatan &amp; Unit Kerja:</span> <strong style="color:#344454;">${escapeHtml(payload.jabatan)} — ${escapeHtml(payload.unitKerja)}</strong></div>
                    <div><span style="color:#77858D;">Hak Akses (Role):</span> <strong style="color:#286879;">${escapeHtml(roleLabel)}</strong></div>
                  </td>
                </tr>
              </table>

              <div style="text-align:center;margin:22px 0;">
                <a href="${escapeHtml(payload.appUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#3B8290;color:#FFFFFF;text-decoration:none;font-size:13.5px;font-weight:bold;padding:12px 24px;border-radius:9px;">
                  Buka ARSIP MANIS &amp; Masuk dengan Google
                </a>
              </div>

              <p style="margin:0 0 8px 0;font-size:12px;line-height:1.6;color:#77858D;">
                <strong>Langkah Aktivasi:</strong> Klik tombol di atas, lalu pilih <strong>Masuk dengan Google</strong> menggunakan alamat email <strong>${escapeHtml(payload.recipientEmail)}</strong>. Profil dan hak akses Anda akan aktif secara otomatis saat login pertama.
              </p>
              <p style="margin:0;font-size:11.5px;line-height:1.5;color:#77858D;word-break:break-all;">
                Atau salin tautan berikut ke browser Anda: <a href="${escapeHtml(payload.appUrl)}" style="color:#3B8290;">${escapeHtml(payload.appUrl)}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#F3F6F6;padding:14px 26px;border-top:1px solid #E1E8E8;font-size:11px;color:#77858D;">
              Email ini dikirim melalui sistem ARSIP MANIS · ${escapeHtml(payload.officeName)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const lines = [
    `To: ${payload.recipientEmail}`,
    `Subject: ${encodeMimeHeaderUtf8(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBase64Utf8(htmlBody).replace(/.{1,76}/g, '$&\r\n').trimEnd(),
  ];

  return encodeBase64UrlUtf8(lines.join('\r\n'));
}

async function postGmailSend(token: string, raw: string): Promise<Response> {
  return await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });
}

export async function sendStaffInviteEmailViaGmail(
  payload: StaffInviteEmailPayload
): Promise<{ messageId: string }> {
  const raw = buildRawInviteMimeMessage(payload);
  const loginHint = auth.currentUser?.email || undefined;

  let token = await acquireGmailSendAccessToken(false, loginHint);
  let response = await postGmailSend(token, raw);

  if (response.status === 401) {
    clearGmailAccessToken();
    token = await acquireGmailSendAccessToken(true, loginHint);
    response = await postGmailSend(token, raw);
  }

  if (!response.ok) {
    const errJson = (await response.json().catch(() => null)) as {
      error?: { message?: string; status?: string };
    } | null;
    const apiMsg = errJson?.error?.message || '';
    if (response.status === 403) {
      clearGmailAccessToken();
      throw new Error(
        apiMsg.toLowerCase().includes('insufficient') ||
          apiMsg.toLowerCase().includes('permission')
          ? 'Izin pengiriman email Gmail belum disetujui. Silakan ulangi dan centang izin kirim email pada popup Google.'
          : apiMsg || 'Akses Gmail API ditolak (403). Pastikan Gmail API aktif di proyek Google Cloud.'
      );
    }
    throw new Error(apiMsg || `Gagal mengirim email melalui Gmail (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as { id?: string };
  return { messageId: data.id || '' };
}
