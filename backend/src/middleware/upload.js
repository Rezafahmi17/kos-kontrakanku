const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const db = require('../config/db');

const localDir = path.join(__dirname, '..', '..', 'uploads');
const storage = multer.memoryStorage();

const isImage = (mime) => /^image\/(jpeg|png|webp|gif)$/.test(mime);
const isPdf = (file) =>
  ['application/pdf', 'application/x-pdf'].includes(file.mimetype) &&
  path.extname(file.originalname).toLowerCase() === '.pdf';

const MAX_FILE_BYTES = 4 * 1024 * 1024;

const rawUpload = multer({
  storage,
  limits: { fileSize: MAX_FILE_BYTES },
  fileFilter: (req, file, cb) => {
    if (isImage(file.mimetype)) return cb(null, true);
    cb(new Error('Hanya file gambar (jpg, png, webp, gif) yang diizinkan'));
  },
});

const rawUploadDocs = multer({
  storage,
  limits: { fileSize: MAX_FILE_BYTES },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'agreement_pdf') {
      if (isPdf(file)) return cb(null, true);
      return cb(new Error('Surat perjanjian harus berformat PDF (.pdf)'));
    }
    if (file.fieldname === 'identity_doc') {
      if (isImage(file.mimetype) || isPdf(file)) return cb(null, true);
      return cb(new Error('Identitas harus berupa gambar (jpg, png, webp) atau PDF'));
    }
    return cb(new Error('Field unggahan tidak dikenali'));
  },
});

// Fitur 144: Validasi magic-bytes isi berkas agar skrip berbahaya yang menyamar jadi gambar/PDF langsung ditolak
function hasValidMagicBytes(buf, mime) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (mime === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/png') {
    return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  }
  if (mime === 'image/gif') {
    return buf.subarray(0, 4).toString('ascii') === 'GIF8';
  }
  if (mime === 'image/webp') {
    return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (mime === 'application/pdf' || mime === 'application/x-pdf') {
    return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  return false;
}

async function saveFileToDb(file) {
  if (!hasValidMagicBytes(file.buffer, file.mimetype)) {
    const err = new Error('Berkas ditolak: isi berkas tidak sesuai dengan format gambar/PDF yang sah');
    err.status = 400;
    throw err;
  }
  const safeExtMap = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'application/pdf': '.pdf',
    'application/x-pdf': '.pdf',
  };
  const ext = safeExtMap[file.mimetype] || '.bin';
  const filename = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  await db.rawQuery(
    'INSERT INTO uploaded_files (filename, mime_type, data) VALUES ($1, $2, $3)',
    [filename, file.mimetype || 'application/octet-stream', file.buffer]
  );
  file.filename = filename;
  return filename;
}

function wrapMulter(middleware) {
  return (req, res, next) => {
    middleware(req, res, async (err) => {
      if (err) return next(err);
      try {
        if (req.file) {
          await saveFileToDb(req.file);
        } else if (Array.isArray(req.files)) {
          for (const f of req.files) await saveFileToDb(f);
        } else if (req.files && typeof req.files === 'object') {
          for (const list of Object.values(req.files)) {
            for (const f of list) await saveFileToDb(f);
          }
        }
        next();
      } catch (dbErr) {
        next(dbErr);
      }
    });
  };
}

const upload = {
  single: (field) => wrapMulter(rawUpload.single(field)),
  array: (field, max) => wrapMulter(rawUpload.array(field, max)),
};

const uploadDocs = {
  fields: (fields) => wrapMulter(rawUploadDocs.fields(fields)),
};

const removeFile = (p) => {
  if (!p || /^https?:\/\//i.test(p)) return;
  const base = path.basename(p);
  db.rawQuery('DELETE FROM uploaded_files WHERE filename = $1', [base]).catch(() => {});
  fs.unlink(path.join(localDir, base), () => {});
};

module.exports = { upload, uploadDocs, removeFile, localDir, hasValidMagicBytes };
