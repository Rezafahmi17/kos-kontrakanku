'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  User, Lock, Mail, Phone, ArrowRight, ArrowLeft, Eye, EyeOff,
  Building2, Home, ShieldCheck, AlertCircle, Clock, Loader2,
  KeyRound, IdCard, FileText, Upload, X, CheckCircle2,
} from 'lucide-react';
import { api, toForm } from '@/lib/api';
import { PASSWORD_POLICY_TEXT, validatePassword } from '@/lib/format';
import { useApp } from '@/components/Providers';
import BrandLogo from '@/components/BrandLogo';

/* ------------------------------------------------------------------ */
/*  Smokey WebGL background                                            */
/* ------------------------------------------------------------------ */

const vertexSmokeySource = `
  attribute vec4 a_position;
  void main() {
    gl_Position = a_position;
  }
`;

const fragmentSmokeySource = `
precision mediump float;

uniform vec2 iResolution;
uniform float iTime;
uniform vec2 iMouse;
uniform vec3 u_color;

void mainImage(out vec4 fragColor, in vec2 fragCoord){
    vec2 centeredUV = (2.0 * fragCoord - iResolution.xy) / min(iResolution.x, iResolution.y);
    float time = iTime * 0.5;

    vec2 mouse = iMouse / iResolution;
    vec2 rippleCenter = 2.0 * mouse - 1.0;

    vec2 distortion = centeredUV;
    for (float i = 1.0; i < 8.0; i++) {
        distortion.x += 0.5 / i * cos(i * 2.0 * distortion.y + time + rippleCenter.x * 3.1415);
        distortion.y += 0.5 / i * cos(i * 2.0 * distortion.x + time + rippleCenter.y * 3.1415);
    }

    float wave = abs(sin(distortion.x + distortion.y + time));
    float glow = smoothstep(0.9, 0.2, wave);

    fragColor = vec4(u_color * glow, 1.0);
}

void main() {
    mainImage(gl_FragColor, gl_FragCoord.xy);
}
`;

const BLUR_CLASS = {
  none: 'au-blur-none',
  sm: 'au-blur-sm',
  md: 'au-blur-md',
  lg: 'au-blur-lg',
  xl: 'au-blur-xl',
  '2xl': 'au-blur-2xl',
  '3xl': 'au-blur-3xl',
};

const hexToRgb = (hex) => [
  parseInt(hex.substring(1, 3), 16) / 255,
  parseInt(hex.substring(3, 5), 16) / 255,
  parseInt(hex.substring(5, 7), 16) / 255,
];

/**
 * Background shader interaktif. Warna dapat diubah lewat prop `color`
 * dan akan bertransisi halus (tanpa membuat ulang konteks WebGL).
 */
export function SmokeyBackground({ backdropBlurAmount = 'sm', color = '#2563eb', className = '' }) {
  const canvasRef = useRef(null);
  const targetColor = useRef(hexToRgb(color));
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    targetColor.current = hexToRgb(color);
  }, [color]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const gl = canvas.getContext('webgl');
    if (!gl) {
      setSupported(false);
      return undefined;
    }

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        gl.deleteShader(s);
        return null;
      }
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, vertexSmokeySource);
    const fs = compile(gl.FRAGMENT_SHADER, fragmentSmokeySource);
    if (!vs || !fs) {
      setSupported(false);
      return undefined;
    }
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setSupported(false);
      return undefined;
    }
    gl.useProgram(program);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(program, 'iResolution');
    const uTime = gl.getUniformLocation(program, 'iTime');
    const uMouse = gl.getUniformLocation(program, 'iMouse');
    const uColor = gl.getUniformLocation(program, 'u_color');

    const mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
    const onMove = (e) => {
      mouse.tx = e.clientX / window.innerWidth;
      mouse.ty = e.clientY / window.innerHeight;
    };
    window.addEventListener('mousemove', onMove);

    const current = [...targetColor.current];
    const start = performance.now();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let raf = 0;

    const render = (now) => {
      const w = Math.floor(canvas.clientWidth * dpr);
      const h = Math.floor(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);

      mouse.x += (mouse.tx - mouse.x) * 0.05;
      mouse.y += (mouse.ty - mouse.y) * 0.05;
      for (let i = 0; i < 3; i += 1) current[i] += (targetColor.current[i] - current[i]) * 0.06;

      gl.uniform2f(uRes, w, h);
      gl.uniform1f(uTime, (now - start) / 1000);
      gl.uniform2f(uMouse, mouse.x * w, (1 - mouse.y) * h);
      gl.uniform3f(uColor, current[0], current[1], current[2]);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('mousemove', onMove);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteBuffer(buf);
    };
  }, []);

  return (
    <div className={`au-smoke ${className}`}>
      {supported ? <canvas ref={canvasRef} className="au-smoke-canvas" /> : <div className="au-smoke-fallback" />}
      <div className={`au-smoke-overlay ${BLUR_CLASS[backdropBlurAmount] || BLUR_CLASS.sm}`} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Input dengan label melayang                                        */
/* ------------------------------------------------------------------ */

function FloatField({ id, label, icon: Icon, type = 'text', value, onChange, autoComplete, minLength, maxLength, required = true, delay = 0 }) {
  const [show, setShow] = useState(false);
  const isPassword = type === 'password';
  return (
    <div className="au-field" style={{ animationDelay: `${delay}ms` }}>
      <input
        id={id}
        type={isPassword && show ? 'text' : type}
        className="au-input"
        placeholder=" "
        value={value}
        onChange={onChange}
        autoComplete={autoComplete}
        minLength={minLength}
        maxLength={maxLength}
        required={required}
      />
      <label htmlFor={id} className="au-label">
        <Icon size={15} />
        <span>{label}</span>
      </label>
      <span className="au-underline" />
      {isPassword && (
        <button
          type="button"
          className="au-eye"
          onClick={() => setShow((s) => !s)}
          aria-label={show ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
          tabIndex={-1}
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Unggah dokumen kaca (Identitas / Surat Perjanjian PDF)             */
/* ------------------------------------------------------------------ */

const formatBytes = (b) => (b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / (1024 * 1024)).toFixed(1)} MB`);

function DocUploadField({ id, label, hint, icon: Icon, accept, file, onSelect, onClear, delay = 0 }) {
  const inputRef = useRef(null);
  return (
    <div className="au-upload-wrap" style={{ animationDelay: `${delay}ms` }}>
      <div className="au-upload-label">
        <Icon size={14} />
        <span>{label}</span>
      </div>
      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={accept}
        className="au-upload-native"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) onSelect(picked);
          e.target.value = '';
        }}
      />
      {file ? (
        <div className="au-upload-box has-file">
          <div className="au-upload-ok"><CheckCircle2 size={16} /></div>
          <div className="au-upload-meta">
            <b title={file.name}>{file.name}</b>
            <span>{formatBytes(file.size)}</span>
          </div>
          <button
            type="button"
            className="au-upload-clear"
            onClick={onClear}
            aria-label={`Hapus ${label}`}
          >
            <X size={15} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="au-upload-box"
          onClick={() => inputRef.current?.click()}
        >
          <Upload size={16} />
          <div className="au-upload-meta">
            <b>Pilih file...</b>
            <span>{hint}</span>
          </div>
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Konfigurasi peran                                                  */
/* ------------------------------------------------------------------ */

const ROLES = {
  penyewa: {
    label: 'Penyewa',
    icon: Home,
    color: '#2563eb',
    allowed: ['customer'],
    loginTitle: 'Selamat Datang Kembali',
    loginSub: 'Masuk untuk mencari, memesan, dan mengelola sewa hunian Anda',
    registerTitle: 'Buat Akun Penyewa',
    registerSub: 'Temukan kos & kontrakan terbaik dalam hitungan menit',
    registerRole: 'customer',
  },
  admin: {
    label: 'Admin / Pengelola',
    icon: ShieldCheck,
    color: '#4f46e5',
    allowed: ['tenant', 'super_admin'],
    loginTitle: 'Portal Pengelola',
    loginSub: 'Masuk sebagai Admin Tenan (pemilik properti) atau Super Admin',
    registerTitle: 'Daftar Admin Tenan',
    registerSub: 'Lengkapi data diri, unggah identitas & surat perjanjian PDF',
    registerRole: 'tenant',
  },
};

const ROLE_NAME = { customer: 'Penyewa', tenant: 'Admin Tenan', super_admin: 'Super Admin' };

/* ------------------------------------------------------------------ */
/*  Form autentikasi (masuk + lupa sandi + daftar, penyewa + admin)    */
/* ------------------------------------------------------------------ */

export function LoginForm({ initialMode = 'login', initialRole = 'penyewa', onRoleChange }) {
  const { login, toast } = useApp();
  const router = useRouter();

  const [mode, setMode] = useState(initialMode);
  const [role, setRole] = useState(initialRole);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [shaking, setShaking] = useState(false);
  const [success, setSuccess] = useState(null);
  const [pending, setPending] = useState('');

  // Login & Register
  const [lf, setLf] = useState({ email: '', password: '' });
  const [rf, setRf] = useState({ name: '', email: '', phone: '', password: '' });
  const [identityDoc, setIdentityDoc] = useState(null);
  const [agreementPdf, setAgreementPdf] = useState(null);

  // Lupa sandi: 0 = form login, 1 = masukkan email, 2 = verifikasi OTP & sandi baru
  const [forgotStep, setForgotStep] = useState(0);
  const [fp, setFp] = useState({ email: '', otp: '', new_password: '', confirm_password: '' });
  const [fpInfo, setFpInfo] = useState({ message: '', dev_otp: '' });

  // Verifikasi 2 langkah (2FA saat login)
  const [twoFa, setTwoFa] = useState(null);
  const [twoFaCode, setTwoFaCode] = useState('');

  // Konfirmasi penggabungan akun sosial dengan akun lama (Fitur 86)
  const [mergeReq, setMergeReq] = useState(null);
  const [mergePassword, setMergePassword] = useState('');

  // Masuk tanpa kata sandi lewat tautan sekali pakai (Fitur 87)
  const [magicMode, setMagicMode] = useState(false);
  const [magicEmail, setMagicEmail] = useState('');
  const [magicInfo, setMagicInfo] = useState({ message: '', dev_magic_link: '' });

  const cfg = ROLES[role];

  // Tinggi kartu mengikuti panel aktif agar transisi slide halus
  const loginRef = useRef(null);
  const registerRef = useRef(null);
  const [height, setHeight] = useState(undefined);
  useLayoutEffect(() => {
    const el = mode === 'login' ? loginRef.current : registerRef.current;
    if (!el) return undefined;
    const update = () => setHeight(el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode, role, err, forgotStep, twoFa, mergeReq, magicMode, magicInfo, pending, identityDoc, agreementPdf]);

  useEffect(() => {
    onRoleChange?.(role);
  }, [role, onRoleChange]);

  const switchMode = (m) => {
    setErr('');
    setForgotStep(0);
    setTwoFa(null);
    setTwoFaCode('');
    setMergeReq(null);
    setMergePassword('');
    setMagicMode(false);
    setMagicInfo({ message: '', dev_magic_link: '' });
    setMode(m);
    if (typeof window !== 'undefined') window.history.replaceState(null, '', m === 'login' ? '/login' : '/register');
  };

  const switchRole = (r) => {
    setErr('');
    setTwoFa(null);
    setTwoFaCode('');
    setMergeReq(null);
    setMergePassword('');
    setMagicMode(false);
    setRole(r);
  };

  const fail = (msg) => {
    setErr(msg);
    setShaking(false);
    requestAnimationFrame(() => setShaking(true));
  };

  const startOAuthLogin = async (provider) => {
    setErr('');
    setBusy(true);
    try {
      const redirectUri = `${window.location.origin}/login?oauth=${provider}`;
      const d = await api(
        `/auth/oauth/${provider}/start?role=${role === 'admin' ? 'tenant' : 'customer'}&redirect_uri=${encodeURIComponent(redirectUri)}`
      );
      window.location.href = d.authUrl;
    } catch (e2) {
      fail(e2.message);
      setBusy(false);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const oauthProvider = params.get('oauth');
    const magicToken = params.get('magic_token');

    if (magicToken) {
      window.history.replaceState(null, '', '/login');
      let cancelled = false;
      setMode('login');
      setBusy(true);
      api('/auth/magic-link/verify', { method: 'POST', body: { token: magicToken } })
        .then((d) => {
          if (cancelled) return;
          setRole(d.user?.role === 'customer' ? 'penyewa' : 'admin');
          setSuccess({
            title: 'Berhasil Masuk Tanpa Sandi',
            sub: `Halo, ${d.user.name}. Mengalihkan ke ${d.user.role === 'customer' ? 'beranda' : 'dashboard'}...`,
          });
          setTimeout(() => {
            login(d.token, d.user);
            toast(`Selamat datang kembali, ${d.user.name}`);
            router.push(d.user.role === 'customer' ? '/' : '/dashboard');
          }, 1100);
        })
        .catch((e2) => {
          if (!cancelled) fail(e2.message);
        })
        .finally(() => {
          if (!cancelled) setBusy(false);
        });
      return () => { cancelled = true; };
    }

    if (!['google', 'facebook', 'x'].includes(oauthProvider || '')) return;

    const code = params.get('code') || '';
    const state = params.get('state') || '';
    const oauthError = params.get('error') || params.get('oauth_error') || '';
    window.history.replaceState(null, '', '/login');

    let cancelled = false;
    setMode('login');
    setRole('penyewa');
    setBusy(true);

    api(`/auth/oauth/${oauthProvider}/callback`, {
      method: 'POST',
      body: {
        code,
        state,
        error: oauthError,
        redirect_uri: `${window.location.origin}/login?oauth=${oauthProvider}`,
      },
    })
      .then((d) => {
        if (cancelled) return;
        if (d.requires_merge_verification) {
          setMergeReq(d);
          setMergePassword('');
          return;
        }
        const targetRole = d.user?.role === 'customer' ? 'penyewa' : 'admin';
        setRole(targetRole);
        const pLabel = oauthProvider === 'x' ? 'X' : oauthProvider[0].toUpperCase() + oauthProvider.slice(1);
        setSuccess({
          title: d.is_new_user ? `Akun ${pLabel} Terdaftar` : `Berhasil Masuk dengan ${pLabel}`,
          sub: `Halo, ${d.user.name}. Mengalihkan ke ${d.user.role === 'customer' ? 'beranda' : 'dashboard'}...`,
        });
        setTimeout(() => {
          login(d.token, d.user);
          toast(`Selamat datang, ${d.user.name}`);
          router.push(d.user.role === 'customer' ? '/' : '/dashboard');
        }, 1100);
      })
      .catch((e2) => {
        if (!cancelled) fail(e2.message);
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });

    return () => { cancelled = true; };
  }, []);

  const submitConfirmMerge = async (e) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/oauth/confirm-merge', {
        method: 'POST',
        body: { merge_token: mergeReq.merge_token, password: mergePassword },
      });
      setMergeReq(null);
      setMergePassword('');
      setRole(d.user?.role === 'customer' ? 'penyewa' : 'admin');
      setSuccess({
        title: 'Akun Berhasil Digabungkan',
        sub: `Halo, ${d.user.name}. Mengalihkan ke ${d.user.role === 'customer' ? 'beranda' : 'dashboard'}...`,
      });
      setTimeout(() => {
        login(d.token, d.user);
        toast(d.message || `Selamat datang, ${d.user.name}`);
        router.push(d.user.role === 'customer' ? '/' : '/dashboard');
      }, 1100);
    } catch (e2) {
      fail(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const submitMagicRequest = async (e) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/magic-link/request', {
        method: 'POST',
        body: { email: magicEmail, origin: window.location.origin },
      });
      setMagicInfo({ message: d.message, dev_magic_link: d.dev_magic_link || '' });
    } catch (e2) {
      fail(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const openForgot = () => {
    setErr('');
    setFp({ email: lf.email || '', otp: '', new_password: '', confirm_password: '' });
    setFpInfo({ message: '', dev_otp: '' });
    setForgotStep(1);
  };

  const closeForgot = () => {
    setErr('');
    setForgotStep(0);
  };

  const handlePickIdentity = (f) => {
    if (f.size > 5 * 1024 * 1024) return fail('Ukuran file identitas maksimal 5 MB');
    if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type) && f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      return fail('Identitas harus berupa foto (JPG/PNG/WEBP) atau PDF');
    }
    setErr('');
    setIdentityDoc(f);
  };

  const handlePickPdf = (f) => {
    if (f.size > 5 * 1024 * 1024) return fail('Ukuran file surat perjanjian maksimal 5 MB');
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      return fail('Surat perjanjian harus berformat PDF (.pdf)');
    }
    setErr('');
    setAgreementPdf(f);
  };

  const finishLogin = (d) => {
    if (!cfg.allowed.includes(d.user.role)) {
      const target = d.user.role === 'customer' ? 'Penyewa' : 'Admin / Pengelola';
      fail(`Akun ini terdaftar sebagai ${ROLE_NAME[d.user.role]}. Silakan masuk melalui tab "${target}".`);
      return;
    }
    setSuccess({
      title: 'Berhasil Masuk',
      sub: `Halo, ${d.user.name}. Mengalihkan ke ${d.user.role === 'customer' ? 'beranda' : 'dashboard'}...`,
    });
    setTimeout(() => {
      login(d.token, d.user);
      toast(`Selamat datang kembali, ${d.user.name}`);
      router.push(d.user.role === 'customer' ? '/' : '/dashboard');
    }, 1100);
  };

  const submitLogin = async (e) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/login', { method: 'POST', body: lf });
      if (d.requires_2fa) {
        if (d.role && !cfg.allowed.includes(d.role)) {
          const target = d.role === 'customer' ? 'Penyewa' : 'Admin / Pengelola';
          fail(`Akun ini terdaftar sebagai ${ROLE_NAME[d.role]}. Silakan masuk melalui tab "${target}".`);
          return;
        }
        setTwoFa({ challenge_id: d.challenge_id, message: d.message, dev_otp: d.dev_otp || '' });
        setTwoFaCode('');
        return;
      }
      finishLogin(d);
    } catch (e2) {
      fail(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const submit2fa = async (e) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/verify-2fa', {
        method: 'POST',
        body: { challenge_id: twoFa.challenge_id, otp: twoFaCode },
      });
      finishLogin(d);
    } catch (e2) {
      fail(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const submitForgotEmail = async (e) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const d = await api('/auth/forgot-password', { method: 'POST', body: { email: fp.email } });
      setFpInfo({ message: d.message, dev_otp: d.dev_otp || '' });
      setForgotStep(2);
    } catch (e2) {
      fail(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const submitResetPassword = async (e) => {
    e.preventDefault();
    setErr('');
    const pwErr = validatePassword(fp.new_password);
    if (pwErr) return fail(pwErr);
    if (fp.new_password !== fp.confirm_password) {
      return fail('Konfirmasi kata sandi tidak cocok');
    }
    setBusy(true);
    try {
      const d = await api('/auth/reset-password', {
        method: 'POST',
        body: { email: fp.email, otp: fp.otp, new_password: fp.new_password },
      });
      setSuccess({
        title: 'Kata Sandi Diperbarui',
        sub: d.message,
      });
      setTimeout(() => {
        setSuccess(null);
        setLf({ email: fp.email, password: '' });
        setForgotStep(0);
        toast('Kata sandi berhasil diperbarui. Silakan masuk.');
      }, 1400);
    } catch (e2) {
      fail(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const submitRegister = async (e) => {
    e.preventDefault();
    setErr('');
    const pwErr = validatePassword(rf.password);
    if (pwErr) return fail(pwErr);
    if (role === 'admin') {
      if (!identityDoc) return fail('Silakan unggah foto/scan kartu identitas terlebih dahulu');
      if (!agreementPdf) return fail('Silakan unggah surat perjanjian berformat PDF terlebih dahulu');
    }
    setBusy(true);
    try {
      const d =
        role === 'admin'
          ? await api('/auth/register', {
              method: 'POST',
              form: toForm(
                { ...rf, role: cfg.registerRole },
                { identity_doc: [identityDoc], agreement_pdf: [agreementPdf] }
              ),
            })
          : await api('/auth/register', { method: 'POST', body: { ...rf, role: cfg.registerRole } });

      if (d.pending) {
        setPending(d.message);
      } else {
        toast(d.message || 'Pendaftaran berhasil, silakan masuk');
        setLf({ email: rf.email, password: '' });
        setRf({ name: '', email: '', phone: '', password: '' });
        switchMode('login');
      }
    } catch (e2) {
      fail(e2.message);
    } finally {
      setBusy(false);
    }
  };

  const RoleIcon = cfg.icon;

  return (
    <div
      className={`au-card ${shaking ? 'au-shake' : ''} ${role === 'admin' ? 'is-admin' : ''}`}
      style={{ '--au-accent': cfg.color }}
      onAnimationEnd={(e) => { if (e.animationName === 'auShake') setShaking(false); }}
    >
      {/* Brand */}
      <div className="au-brand">
        <BrandLogo size={36} dark accent={cfg.color} />
      </div>

      {/* Slider peran */}
      <div className="au-seg" role="tablist" aria-label="Jenis akun">
        <span className="au-seg-pill" style={{ transform: `translateX(${role === 'admin' ? '100%' : '0'})` }} />
        {Object.entries(ROLES).map(([k, r]) => {
          const I = r.icon;
          return (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={role === k}
              className={`au-seg-btn ${role === k ? 'on' : ''}`}
              onClick={() => switchRole(k)}
            >
              <I size={15} />
              <span>{r.label}</span>
            </button>
          );
        })}
      </div>

      {/* Panel slide masuk / daftar */}
      <div className="au-viewport" style={{ height }}>
        <div className={`au-track ${mode === 'register' ? 'at-register' : ''}`}>
          {/* ---------- MASUK & 2FA & MERGE & MAGIC LINK & LUPA SANDI ---------- */}
          <section ref={loginRef} className={`au-panel ${mode === 'login' ? 'is-active' : ''}`} aria-hidden={mode !== 'login'}>
            {mergeReq ? (
              <div className="au-forgot-view" key="merge">
                <div className="au-head">
                  <div className="au-head-icon"><ShieldCheck size={18} /></div>
                  <h2>Konfirmasi Gabung Akun</h2>
                  <p>{mergeReq.message}</p>
                </div>

                {err && mode === 'login' && (
                  <div className="au-alert"><AlertCircle size={16} /><span>{err}</span></div>
                )}

                <form className="au-form" onSubmit={submitConfirmMerge}>
                  <FloatField
                    id="merge_password" label="Kata Sandi Akun Lama" icon={Lock} type="password" autoComplete="current-password"
                    value={mergePassword} onChange={(e) => setMergePassword(e.target.value)} delay={60}
                  />
                  <button type="submit" className="au-submit" disabled={busy} style={{ animationDelay: '120ms' }}>
                    {busy ? <Loader2 size={18} className="au-spin" /> : null}
                    <span>{busy ? 'Memverifikasi...' : 'Verifikasi & Gabungkan Akun'}</span>
                    {!busy && <ArrowRight size={18} className="au-arrow" />}
                  </button>
                </form>

                <div className="au-forgot-actions">
                  <button type="button" onClick={() => { setErr(''); setMergeReq(null); setMergePassword(''); }}>
                    <ArrowLeft size={13} />
                    <span>Batalkan Penggabungan</span>
                  </button>
                </div>
              </div>
            ) : magicMode ? (
              <div className="au-forgot-view" key="magic">
                <div className="au-head">
                  <div className="au-head-icon"><Mail size={18} /></div>
                  <h2>Masuk Tanpa Kata Sandi</h2>
                  <p>Kami akan mengirimkan tautan masuk sekali pakai (berlaku 10 menit) ke email Anda</p>
                </div>

                {magicInfo.message && (
                  <div className="au-note">
                    <Mail size={15} />
                    <div>
                      <div>{magicInfo.message}</div>
                      {magicInfo.dev_magic_link && (
                        <a href={magicInfo.dev_magic_link} className="au-magic-a">
                          Buka Tautan Masuk Sekali Pakai
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {err && mode === 'login' && (
                  <div className="au-alert"><AlertCircle size={16} /><span>{err}</span></div>
                )}

                <form className="au-form" onSubmit={submitMagicRequest}>
                  <FloatField
                    id="magic_email" label="Alamat Email Terdaftar" icon={Mail} type="email" autoComplete="email"
                    value={magicEmail} onChange={(e) => setMagicEmail(e.target.value)} delay={60}
                  />
                  <button type="submit" className="au-submit" disabled={busy} style={{ animationDelay: '120ms' }}>
                    {busy ? <Loader2 size={18} className="au-spin" /> : null}
                    <span>{busy ? 'Mengirim tautan...' : 'Kirim Tautan Masuk'}</span>
                    {!busy && <ArrowRight size={18} className="au-arrow" />}
                  </button>
                </form>

                <div className="au-forgot-actions">
                  <button type="button" onClick={() => { setErr(''); setMagicMode(false); setMagicInfo({ message: '', dev_magic_link: '' }); }}>
                    <ArrowLeft size={13} />
                    <span>Kembali ke Masuk</span>
                  </button>
                </div>
              </div>
            ) : twoFa ? (
              <div className="au-forgot-view" key="twofa">
                <div className="au-head">
                  <div className="au-head-icon"><KeyRound size={18} /></div>
                  <h2>Verifikasi 2 Langkah</h2>
                  <p>Masukkan kode sekali pakai 6 digit untuk melanjutkan masuk ke akun Anda</p>
                </div>

                {twoFa.message && (
                  <div className="au-note">
                    <KeyRound size={15} />
                    <div>
                      <div>{twoFa.message}</div>
                      {twoFa.dev_otp && (
                        <div className="au-otp-pill">Kode OTP: <b>{twoFa.dev_otp}</b></div>
                      )}
                    </div>
                  </div>
                )}

                {err && mode === 'login' && (
                  <div className="au-alert"><AlertCircle size={16} /><span>{err}</span></div>
                )}

                <form className="au-form" onSubmit={submit2fa}>
                  <FloatField
                    id="twofa_otp" label="Kode Verifikasi (6 Digit)" icon={KeyRound} type="text" maxLength={6}
                    value={twoFaCode} onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, ''))} delay={60}
                  />
                  <button type="submit" className="au-submit" disabled={busy} style={{ animationDelay: '120ms' }}>
                    {busy ? <Loader2 size={18} className="au-spin" /> : null}
                    <span>{busy ? 'Memverifikasi...' : 'Verifikasi & Masuk'}</span>
                    {!busy && <ArrowRight size={18} className="au-arrow" />}
                  </button>
                </form>

                <div className="au-forgot-actions">
                  <button type="button" onClick={() => { setErr(''); setTwoFa(null); setTwoFaCode(''); }}>
                    <ArrowLeft size={13} />
                    <span>Kembali ke Masuk</span>
                  </button>
                </div>
              </div>
            ) : forgotStep === 0 ? (
              <>
                <div className="au-head" key={`l-${role}`}>
                  <div className="au-head-icon"><RoleIcon size={18} /></div>
                  <h2>{cfg.loginTitle}</h2>
                  <p>{cfg.loginSub}</p>
                </div>

                {err && mode === 'login' && (
                  <div className="au-alert"><AlertCircle size={16} /><span>{err}</span></div>
                )}

                <form className="au-form" onSubmit={submitLogin} key={`lf-${role}`}>
                  <FloatField
                    id="login_email" label="Alamat Email" icon={Mail} type="email" autoComplete="email"
                    value={lf.email} onChange={(e) => setLf({ ...lf, email: e.target.value })} delay={60}
                  />
                  <FloatField
                    id="login_password" label="Kata Sandi" icon={Lock} type="password" autoComplete="current-password"
                    value={lf.password} onChange={(e) => setLf({ ...lf, password: e.target.value })} delay={120}
                  />
                  <div className="au-forgot-row" style={{ justifyContent: 'space-between' }}>
                    <button
                      type="button"
                      className="au-forgot-link"
                      onClick={() => { setErr(''); setMagicEmail(lf.email || ''); setMagicInfo({ message: '', dev_magic_link: '' }); setMagicMode(true); }}
                    >
                      Masuk lewat tautan email
                    </button>
                    <button type="button" className="au-forgot-link" onClick={openForgot}>
                      Lupa kata sandi?
                    </button>
                  </div>
                  <button type="submit" className="au-submit" disabled={busy} style={{ animationDelay: '180ms' }}>
                    {busy ? <Loader2 size={18} className="au-spin" /> : null}
                    <span>{busy ? 'Memverifikasi...' : `Masuk sebagai ${role === 'admin' ? 'Pengelola' : 'Penyewa'}`}</span>
                    {!busy && <ArrowRight size={18} className="au-arrow" />}
                  </button>
                </form>

                {role === 'penyewa' && (
                  <>
                    <div className="au-divider"><span>ATAU MASUK DENGAN</span></div>
                    <div className="au-social-grid">
                      <button type="button" className="au-social-btn" onClick={() => startOAuthLogin('google')} disabled={busy}>
                        <span>Google</span>
                      </button>
                      <button type="button" className="au-social-btn" onClick={() => startOAuthLogin('facebook')} disabled={busy}>
                        <span>Facebook</span>
                      </button>
                      <button type="button" className="au-social-btn" onClick={() => startOAuthLogin('x')} disabled={busy}>
                        <span>X</span>
                      </button>
                    </div>
                  </>
                )}

                <p className="au-switch">
                  {role === 'admin' ? 'Pemilik properti dan belum punya akun?' : 'Belum punya akun?'}{' '}
                  <button type="button" onClick={() => switchMode('register')}>Daftar sekarang</button>
                </p>
              </>
            ) : (
              <div className="au-forgot-view" key={`fp-${forgotStep}`}>
                <div className="au-head">
                  <div className="au-head-icon"><KeyRound size={18} /></div>
                  <h2>{forgotStep === 1 ? 'Lupa Kata Sandi' : 'Atur Ulang Sandi'}</h2>
                  <p>
                    {forgotStep === 1
                      ? 'Masukkan email terdaftar Anda untuk mendapatkan kode verifikasi 6 digit'
                      : `Masukkan kode verifikasi untuk ${fp.email}`}
                  </p>
                </div>

                {forgotStep === 2 && fpInfo.message && (
                  <div className="au-note">
                    <KeyRound size={15} />
                    <div>
                      <div>{fpInfo.message}</div>
                      {fpInfo.dev_otp && (
                        <div className="au-otp-pill">Kode OTP: <b>{fpInfo.dev_otp}</b></div>
                      )}
                    </div>
                  </div>
                )}

                {err && mode === 'login' && (
                  <div className="au-alert"><AlertCircle size={16} /><span>{err}</span></div>
                )}

                {forgotStep === 1 ? (
                  <form className="au-form" onSubmit={submitForgotEmail}>
                    <FloatField
                      id="fp_email" label="Alamat Email Terdaftar" icon={Mail} type="email" autoComplete="email"
                      value={fp.email} onChange={(e) => setFp({ ...fp, email: e.target.value })} delay={60}
                    />
                    <button type="submit" className="au-submit" disabled={busy} style={{ animationDelay: '120ms' }}>
                      {busy ? <Loader2 size={18} className="au-spin" /> : null}
                      <span>{busy ? 'Mengirim kode...' : 'Kirim Kode Verifikasi'}</span>
                      {!busy && <ArrowRight size={18} className="au-arrow" />}
                    </button>
                  </form>
                ) : (
                  <form className="au-form" onSubmit={submitResetPassword}>
                    <FloatField
                      id="fp_otp" label="Kode Verifikasi (6 Digit)" icon={KeyRound} type="text" maxLength={6}
                      value={fp.otp} onChange={(e) => setFp({ ...fp, otp: e.target.value.replace(/\D/g, '') })} delay={60}
                    />
                    <FloatField
                      id="fp_new_pass" label="Kata Sandi Baru (min. 8 karakter)" icon={Lock} type="password"
                      autoComplete="new-password" minLength={8}
                      value={fp.new_password} onChange={(e) => setFp({ ...fp, new_password: e.target.value })} delay={120}
                    />
                    <FloatField
                      id="fp_confirm_pass" label="Ulangi Kata Sandi Baru" icon={Lock} type="password"
                      autoComplete="new-password" minLength={8}
                      value={fp.confirm_password} onChange={(e) => setFp({ ...fp, confirm_password: e.target.value })} delay={170}
                    />
                    <p className="au-pw-hint">{PASSWORD_POLICY_TEXT}</p>
                    <button type="submit" className="au-submit" disabled={busy} style={{ animationDelay: '220ms' }}>
                      {busy ? <Loader2 size={18} className="au-spin" /> : null}
                      <span>{busy ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}</span>
                      {!busy && <ArrowRight size={18} className="au-arrow" />}
                    </button>
                  </form>
                )}

                <div className="au-forgot-actions">
                  {forgotStep === 2 && (
                    <button type="button" onClick={submitForgotEmail} disabled={busy}>
                      Kirim ulang kode
                    </button>
                  )}
                  <button type="button" onClick={closeForgot}>
                    <ArrowLeft size={13} />
                    <span>Kembali ke Masuk</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* ---------- DAFTAR ---------- */}
          <section ref={registerRef} className={`au-panel ${mode === 'register' ? 'is-active' : ''}`} aria-hidden={mode !== 'register'}>
            {pending ? (
              <div className="au-pending">
                <div className="au-pending-icon"><Clock size={30} /></div>
                <h2>Pendaftaran Terkirim</h2>
                <p>{pending}</p>
                <button
                  type="button"
                  className="au-submit"
                  onClick={() => {
                    setPending('');
                    setRf({ name: '', email: '', phone: '', password: '' });
                    setIdentityDoc(null);
                    setAgreementPdf(null);
                    switchMode('login');
                  }}
                >
                  <ArrowLeft size={18} />
                  <span>Kembali ke Halaman Masuk</span>
                </button>
              </div>
            ) : (
              <>
                <div className="au-head" key={`r-${role}`}>
                  <div className="au-head-icon"><RoleIcon size={18} /></div>
                  <h2>{cfg.registerTitle}</h2>
                  <p>{cfg.registerSub}</p>
                </div>

                {role === 'admin' && (
                  <div className="au-note">
                    <ShieldCheck size={15} />
                    <span>Wajib unggah identitas &amp; surat perjanjian PDF. Akun aktif setelah diverifikasi Super Admin.</span>
                  </div>
                )}

                {err && mode === 'register' && (
                  <div className="au-alert"><AlertCircle size={16} /><span>{err}</span></div>
                )}

                <form className="au-form" onSubmit={submitRegister} key={`rf-${role}`}>
                  <FloatField
                    id="reg_name" label="Nama Lengkap" icon={User} autoComplete="name"
                    value={rf.name} onChange={(e) => setRf({ ...rf, name: e.target.value })} delay={60}
                  />
                  <FloatField
                    id="reg_email" label="Alamat Email" icon={Mail} type="email" autoComplete="email"
                    value={rf.email} onChange={(e) => setRf({ ...rf, email: e.target.value })} delay={100}
                  />
                  <FloatField
                    id="reg_phone" label="Nomor WhatsApp" icon={Phone} type="tel" autoComplete="tel"
                    required={role === 'admin'}
                    value={rf.phone} onChange={(e) => setRf({ ...rf, phone: e.target.value })} delay={140}
                  />
                  <FloatField
                    id="reg_password" label="Kata Sandi (min. 8 karakter)" icon={Lock} type="password"
                    autoComplete="new-password" minLength={8}
                    value={rf.password} onChange={(e) => setRf({ ...rf, password: e.target.value })} delay={180}
                  />
                  <p className="au-pw-hint">{PASSWORD_POLICY_TEXT}</p>

                  {role === 'admin' && (
                    <div className="au-docs-grid">
                      <DocUploadField
                        id="reg_identity"
                        label="Unggah Identitas (KTP / SIM)"
                        hint="JPG, PNG, atau PDF (maks. 5 MB)"
                        icon={IdCard}
                        accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
                        file={identityDoc}
                        onSelect={handlePickIdentity}
                        onClear={() => setIdentityDoc(null)}
                        delay={220}
                      />
                      <DocUploadField
                        id="reg_agreement"
                        label="Surat Perjanjian (PDF)"
                        hint="Wajib file .pdf (maks. 5 MB)"
                        icon={FileText}
                        accept="application/pdf,.pdf"
                        file={agreementPdf}
                        onSelect={handlePickPdf}
                        onClear={() => setAgreementPdf(null)}
                        delay={260}
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    className="au-submit"
                    disabled={busy}
                    style={{ animationDelay: role === 'admin' ? '300ms' : '220ms' }}
                  >
                    {busy ? <Loader2 size={18} className="au-spin" /> : null}
                    <span>{busy ? 'Memproses...' : role === 'admin' ? 'Ajukan Akun Pengelola' : 'Buat Akun Penyewa'}</span>
                    {!busy && <ArrowRight size={18} className="au-arrow" />}
                  </button>
                </form>

                <p className="au-switch">
                  Sudah punya akun?{' '}
                  <button type="button" onClick={() => switchMode('login')}>Masuk di sini</button>
                </p>
              </>
            )}
          </section>
        </div>
      </div>

      {/* Animasi sukses */}
      {success && (
        <div className="au-success">
          <svg className="au-check" viewBox="0 0 52 52" aria-hidden="true">
            <circle className="au-check-circle" cx="26" cy="26" r="24" fill="none" />
            <path className="au-check-mark" fill="none" d="M15 27l7 7 15-16" />
          </svg>
          <h3>{success.title}</h3>
          <p>{success.sub}</p>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Halaman autentikasi lengkap (latar + form)                         */
/* ------------------------------------------------------------------ */

export default function AuthScreen({ initialMode = 'login' }) {
  const [role, setRole] = useState('penyewa');
  return (
    <main className="au-screen">
      <SmokeyBackground color={ROLES[role].color} backdropBlurAmount="sm" />
      <Link href="/" className="au-back">
        <ArrowLeft size={16} />
        <span>Kembali ke Beranda</span>
      </Link>
      <div className="au-center">
        <LoginForm initialMode={initialMode} onRoleChange={setRole} />
        <p className="au-foot">&copy; {new Date().getFullYear()} SIMKOS &mdash; Sistem Informasi Manajemen Kos &amp; Kontrakan</p>
      </div>
    </main>
  );
}
