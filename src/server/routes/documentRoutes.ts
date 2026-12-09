import { Router } from 'express';
import ExcelJS from 'exceljs';
import multer from 'multer';
import {
  generateBeritaAcaraPdfBuffer,
  generateReportPdfBuffer,
} from '../pdfService.ts';
import type { BeritaAcaraSnapshot } from '../../types/sipar.ts';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function readCellStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.text === 'string') return obj.text.trim();
    if (obj.result !== undefined && obj.result !== null) return String(obj.result).trim();
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((r: { text?: string }) => String(r?.text || '')).join('').trim();
    }
  }
  return String(val).trim();
}

router.post('/berita-acara-pdf', async (req, res) => {
  try {
    const snapshot = req.body?.snapshot as BeritaAcaraSnapshot | undefined;
    const verificationToken = String(req.body?.verificationToken || '');
    const download = Boolean(req.body?.download);

    if (!snapshot || !snapshot.documentNumber || !verificationToken) {
      res.status(400).json({ error: 'Data Berita Acara tidak lengkap.' });
      return;
    }

    const appUrl =
      process.env.APP_URL ||
      (req.get('host') ? `${req.protocol}://${req.get('host')}` : 'http://localhost:3000');

    const pdfBuffer = await generateBeritaAcaraPdfBuffer(
      snapshot,
      verificationToken,
      appUrl
    );
    const safeFileName = `${snapshot.documentNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_rev${snapshot.revisionNumber || 1}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${safeFileName}"`
    );
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Render Berita Acara PDF error:', err);
    res.status(500).json({ error: 'Gagal membuat file PDF Berita Acara.' });
  }
});

router.post('/report-pdf', async (req, res) => {
  try {
    const title = String(req.body?.title || 'LAPORAN ARSIP MANIS');
    const subtitle = String(req.body?.subtitle || '');
    const headers = Array.isArray(req.body?.headers)
      ? req.body.headers.map((h: unknown) => String(h ?? ''))
      : [];
    const rows = Array.isArray(req.body?.rows)
      ? req.body.rows.map((r: unknown[]) =>
          Array.isArray(r) ? r.map((c) => String(c ?? '-')) : []
        )
      : [];
    const officeHeader =
      typeof req.body?.officeHeader === 'string' ? req.body.officeHeader : undefined;
    const fileName = String(req.body?.fileName || 'laporan_arsip_manis.pdf').replace(
      /[^a-zA-Z0-9_.-]/g,
      '_'
    );

    const pdfBuffer = await generateReportPdfBuffer(
      title,
      subtitle,
      headers,
      rows,
      officeHeader
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Render report PDF error:', err);
    res.status(500).json({ error: 'Gagal membuat file PDF laporan.' });
  }
});

router.get('/template-excel', async (_req, res) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Template_Arsip');
    ws.addRow([
      'kode_arsip',
      'kategori',
      'desa',
      'kecamatan',
      'jenis_hak',
      'nomor_hak',
      'nomor_surat_ukur',
      'tahun_su',
      'nomor_berkas',
      'jenis_kegiatan',
      'tahun_kegiatan',
      'nama_pemohon',
      'tahun',
      'lokasi_penyimpanan',
      'rak',
      'lemari',
      'nomor_boks',
      'keterangan',
    ]);
    ws.addRow([
      'BT-2026-001',
      'BT',
      'Karanganyar',
      'Indramayu',
      'Hak Milik',
      'HM 00123',
      'SU 100/2020',
      '',
      '',
      '',
      '',
      '',
      2020,
      'Ruang Arsip Lt. 1',
      'R-01',
      'L-01',
      'BOX-01',
      'Contoh baris Buku Tanah',
    ]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="template_import_arsip_sipar.xlsx"'
    );
    res.send(buf);
  } catch (err) {
    console.error('Template Excel error:', err);
    res.status(500).json({ error: 'Gagal membuat template Excel.' });
  }
});

router.post('/export-excel', async (req, res) => {
  try {
    const sheetName = String(req.body?.sheetName || 'Data').slice(0, 31);
    const headers = Array.isArray(req.body?.headers)
      ? req.body.headers.map((h: unknown) => String(h ?? ''))
      : [];
    const rows = Array.isArray(req.body?.rows) ? (req.body.rows as unknown[][]) : [];
    const fileName = String(req.body?.fileName || 'export_arsip_manis.xlsx').replace(
      /[^a-zA-Z0-9_.-]/g,
      '_'
    );

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(sheetName || 'Data');
    if (headers.length > 0) {
      ws.addRow(headers);
    }
    for (const row of rows) {
      if (Array.isArray(row)) {
        ws.addRow(row);
      }
    }

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(buf);
  } catch (err) {
    console.error('Export Excel error:', err);
    res.status(500).json({ error: 'Gagal mengekspor Excel.' });
  }
});

router.post('/parse-excel', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'File Excel (.xlsx/.xls) wajib diunggah.' });
      return;
    }

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(req.file.buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws || ws.rowCount < 2) {
      res.status(400).json({ error: 'File Excel kosong atau tidak memiliki baris data.' });
      return;
    }

    const headerRow = ws.getRow(1);
    const headers: string[] = [];
    headerRow.eachCell((cell, colNumber) => {
      headers[colNumber] = readCellStr(cell.value);
    });

    const rows: Record<string, string>[] = [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const obj: Record<string, string> = {};
      let hasValue = false;
      headers.forEach((h, colIdx) => {
        if (!h) return;
        const valStr = readCellStr(row.getCell(colIdx).value);
        if (valStr !== '') {
          hasValue = true;
        }
        obj[h] = valStr;
      });
      if (hasValue) rows.push(obj);
    });

    if (rows.length === 0) {
      res.status(400).json({ error: 'Tidak ada baris data di file Excel.' });
      return;
    }

    res.json({ rows });
  } catch (err: unknown) {
    console.error('Parse Excel error:', err);
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal membaca file Excel.',
    });
  }
});

export default router;
