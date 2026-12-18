import * as THREE from 'three';

export function createRadialContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.08,
      size / 2,
      size / 2,
      size * 0.48,
    );
    gradient.addColorStop(0, 'rgba(15, 23, 42, 0.58)');
    gradient.addColorStop(0.55, 'rgba(23, 37, 84, 0.25)');
    gradient.addColorStop(1, 'rgba(23, 37, 84, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createBookCoverTexture(
  renderer: THREE.WebGLRenderer,
  size: number,
  subtitle = 'THE LEARNING UNIVERSE',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = Math.round(size * 1.32);
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Deep Midnight Navy -> Deep Indigo -> Royal Blue surface
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#172554');
    grad.addColorStop(0.55, '#272979');
    grad.addColorStop(1, '#3730A3');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle linen weave texture
    ctx.strokeStyle = 'rgba(255,255,255,0.025)';
    ctx.lineWidth = 1;
    const step = Math.max(6, Math.round(w / 90));
    for (let x = 0; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Gold/Amber hairline double frame
    const pad = Math.round(w * 0.09);
    ctx.strokeStyle = 'rgba(244, 184, 96, 0.72)';
    ctx.lineWidth = Math.max(2, Math.round(w * 0.005));
    ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

    const innerPad = pad + Math.round(w * 0.022);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.42)';
    ctx.lineWidth = Math.max(1, Math.round(w * 0.0025));
    ctx.strokeRect(innerPad, innerPad, w - innerPad * 2, h - innerPad * 2);

    // Geometric compass / pathway crest
    const cx = w * 0.5;
    const cy = h * 0.4;
    const r = w * 0.17;
    ctx.strokeStyle = '#22D3EE';
    ctx.lineWidth = Math.max(2.5, Math.round(w * 0.006));
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#F4B860';
    ctx.lineWidth = Math.max(2, Math.round(w * 0.005));
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.65, -Math.PI * 0.25, Math.PI * 1.15);
    ctx.stroke();

    ctx.fillStyle = '#22D3EE';
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.16, 0, Math.PI * 2);
    ctx.fill();

    // Title Typography
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${Math.round(w * 0.11)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillText('OCTA237', cx, h * 0.66);

    ctx.fillStyle = '#A5F3FC';
    ctx.font = `600 ${Math.round(w * 0.038)}px "Public Sans", system-ui, sans-serif`;
    ctx.fillText('JAMB UTME KNOWLEDGE EDITION', cx, h * 0.725);

    ctx.fillStyle = '#F4B860';
    ctx.font = `600 ${Math.round(w * 0.03)}px "IBM Plex Mono", monospace`;
    ctx.fillText(subtitle, cx, h * 0.83);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}

export function createPageSpreadTexture(
  renderer: THREE.WebGLRenderer,
  size: number,
  side: 'left' | 'right',
  subjects: readonly string[],
  activeSubject: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = Math.round(size * 1.32);
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Crisp high-readability warm parchment / soft blue-white paper
    ctx.fillStyle = '#FAFBFF';
    ctx.fillRect(0, 0, w, h);

    // Subtle gutter shadow along spine
    const gutterGrad =
      side === 'left'
        ? ctx.createLinearGradient(w * 0.84, 0, w, 0)
        : ctx.createLinearGradient(0, 0, w * 0.16, 0);
    if (side === 'left') {
      gutterGrad.addColorStop(0, 'rgba(23, 37, 84, 0)');
      gutterGrad.addColorStop(1, 'rgba(23, 37, 84, 0.12)');
      ctx.fillStyle = gutterGrad;
      ctx.fillRect(w * 0.84, 0, w * 0.16, h);
    } else {
      gutterGrad.addColorStop(0, 'rgba(23, 37, 84, 0.12)');
      gutterGrad.addColorStop(1, 'rgba(23, 37, 84, 0)');
      ctx.fillStyle = gutterGrad;
      ctx.fillRect(0, 0, w * 0.16, h);
    }

    const padX = Math.round(w * 0.12);
    ctx.textAlign = 'left';

    if (side === 'left') {
      ctx.fillStyle = '#3730A3';
      ctx.font = `700 ${Math.round(w * 0.042)}px "IBM Plex Mono", monospace`;
      ctx.fillText('SYLLABUS ARCHITECTURE', padX, h * 0.13);

      ctx.fillStyle = '#172554';
      ctx.font = `700 ${Math.round(w * 0.068)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillText('Every Subject', padX, h * 0.2);
      ctx.fillText('Structured Clearly', padX, h * 0.26);

      // Diagram showing Subject -> Topic -> Question -> Insight
      const nodes = [
        { label: '01 · Pick Subject', color: '#3730A3' },
        { label: '02 · Explore Topics', color: '#3B82F6' },
        { label: '03 · Timed CBT Question', color: '#0E7490' },
        { label: '04 · Answer Insight', color: '#147A54' },
      ];
      nodes.forEach((node, i) => {
        const y = h * (0.36 + i * 0.13);
        ctx.fillStyle = '#EEF2FF';
        ctx.strokeStyle = node.color;
        ctx.lineWidth = Math.max(2, Math.round(w * 0.004));
        ctx.beginPath();
        ctx.roundRect(padX, y, w - padX * 2, h * 0.09, Math.round(w * 0.02));
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = node.color;
        ctx.font = `700 ${Math.round(w * 0.044)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillText(node.label, padX + Math.round(w * 0.04), y + h * 0.058);
      });
    } else {
      ctx.fillStyle = '#3730A3';
      ctx.font = `700 ${Math.round(w * 0.042)}px "IBM Plex Mono", monospace`;
      ctx.fillText('ACTIVE JAMB SUBJECTS', padX, h * 0.13);

      ctx.fillStyle = '#172554';
      ctx.font = `700 ${Math.round(w * 0.062)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillText('UTME Learning Tracks', padX, h * 0.195);

      const list = subjects.slice(0, 6);
      list.forEach((name, i) => {
        const isCurrent = name.toLowerCase() === activeSubject.toLowerCase();
        const y = h * (0.27 + i * 0.108);
        ctx.fillStyle = isCurrent ? '#172554' : '#F4F6FF';
        ctx.strokeStyle = isCurrent ? '#22D3EE' : '#CBD5E1';
        ctx.lineWidth = isCurrent
          ? Math.max(3, Math.round(w * 0.006))
          : Math.max(1.5, Math.round(w * 0.003));
        ctx.beginPath();
        ctx.roundRect(padX, y, w - padX * 2, h * 0.082, Math.round(w * 0.018));
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isCurrent ? '#FFFFFF' : '#172554';
        ctx.font = `${isCurrent ? '700' : '600'} ${Math.round(w * 0.046)}px "Public Sans", system-ui, sans-serif`;
        ctx.fillText(name, padX + Math.round(w * 0.04), y + h * 0.052);
      });
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}
