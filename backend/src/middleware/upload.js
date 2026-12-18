const multer = require('multer');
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

async function saveFileToDb(file) {
  const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
  const filename = `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`;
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

module.exports = { upload, uploadDocs, removeFile, localDir };
