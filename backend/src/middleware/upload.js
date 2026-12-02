const multer = require('multer');
const path = require('path');
const fs = require('fs');

const dir = path.join(__dirname, '..', '..', 'uploads');
fs.mkdirSync(dir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, dir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) return cb(null, true);
    cb(new Error('Hanya file gambar (jpg, png, webp, gif) yang diizinkan'));
  },
});

const isImage = (mime) => /^image\/(jpeg|png|webp|gif)$/.test(mime);
const isPdf = (file) =>
  ['application/pdf', 'application/x-pdf'].includes(file.mimetype) &&
  path.extname(file.originalname).toLowerCase() === '.pdf';

const uploadDocs = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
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

const removeFile = (p) => {
  if (!p) return;
  fs.unlink(path.join(dir, path.basename(p)), () => {});
};

module.exports = { upload, uploadDocs, removeFile };
