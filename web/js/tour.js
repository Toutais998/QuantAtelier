// QuantAtelier — 4-step guided spotlight tour (zero dependencies).
// Auto-opens once unless qa.tour.v1.dismissed; keyboard + focus managed.

import { loadTourState, saveTourState } from './profile.js';

const STEPS = [
  {
    selector: '#open-profile',
    title: '你的量化档案',
    text: '查看学习进度、风险纪律上限与本地统计，全部数据仅保存在浏览器。',
  },
  {
    selector: '.stepper',
    title: '双区导航',
    text: '左侧「教学工坊」循序体验策略机制，右侧「模拟实盘」演练风控与部署路线。',
  },
  {
    selector: '.overview-hero',
    title: '交易回放剧场',
    text: '逐根观看 T 收盘信号与 T+1 开盘成交，直观看见滑点与手续费的影响。',
  },
  {
    selector: '#open-basics',
    title: '随时查阅基础概念',
    text: '点击打开 K 线、盘口价差与滑点微实验，随学随查。',
  },
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function setBackgroundInert(active) {
  if (typeof document === 'undefined') return;
  const landmarks = document.querySelectorAll(
    '.app-header, .stepper, #stage-body, .app-footer',
  );
  for (const el of landmarks) {
    if (active) {
      el.setAttribute('inert', '');
      el.inert = true;
      el.setAttribute('aria-hidden', 'true');
    } else {
      el.removeAttribute('inert');
      el.inert = false;
      el.removeAttribute('aria-hidden');
    }
  }
}

export function initTour(options = {}) {
  const root = document.getElementById('tour-root') || document.body;
  root.innerHTML = '';
  root.className = 'tour-root';
  root.hidden = true;

  const scrimTop = document.createElement('div');
  scrimTop.className = 'tour-scrim tour-scrim-top';
  const scrimRight = document.createElement('div');
  scrimRight.className = 'tour-scrim tour-scrim-right';
  const scrimBottom = document.createElement('div');
  scrimBottom.className = 'tour-scrim tour-scrim-bottom';
  const scrimLeft = document.createElement('div');
  scrimLeft.className = 'tour-scrim tour-scrim-left';
  const scrims = [scrimTop, scrimRight, scrimBottom, scrimLeft];

  const outline = document.createElement('div');
  outline.className = 'tour-outline';
  outline.setAttribute('aria-hidden', 'true');

  const card = document.createElement('div');
  card.className = 'tour-card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'tour-title');
  card.setAttribute('aria-describedby', 'tour-desc');
  card.tabIndex = -1;

  const cardHead = document.createElement('div');
  cardHead.className = 'tour-card-head';
  const progress = document.createElement('span');
  progress.className = 'tour-progress';
  progress.id = 'tour-progress';
  const dots = document.createElement('span');
  dots.className = 'tour-dots';
  dots.setAttribute('aria-hidden', 'true');
  const dotEls = STEPS.map(() => {
    const d = document.createElement('span');
    d.className = 'tour-dot';
    dots.appendChild(d);
    return d;
  });
  cardHead.append(progress, dots);

  const title = document.createElement('h2');
  title.className = 'tour-title';
  title.id = 'tour-title';
  const desc = document.createElement('p');
  desc.className = 'tour-desc';
  desc.id = 'tour-desc';

  const actions = document.createElement('div');
  actions.className = 'tour-actions';
  const skipBtn = document.createElement('button');
  skipBtn.type = 'button';
  skipBtn.className = 'btn btn-secondary btn-sm tour-skip';
  skipBtn.id = 'tour-skip';
  skipBtn.textContent = '跳过引导';
  const spacer = document.createElement('span');
  spacer.className = 'tour-actions-spacer';
  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'btn btn-secondary btn-sm tour-prev';
  prevBtn.id = 'tour-prev';
  prevBtn.textContent = '上一步';
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'btn btn-primary btn-sm tour-next';
  nextBtn.id = 'tour-next';
  nextBtn.textContent = '下一步';
  actions.append(skipBtn, spacer, prevBtn, nextBtn);

  card.append(cardHead, title, desc, actions);
  root.append(scrimTop, scrimRight, scrimBottom, scrimLeft, outline, card);

  const state = {
    isOpen: false,
    stepIndex: 0,
    lastFocus: null,
    trigger: null,
    positionRaf: 0,
    positionTimer: 0,
    ensuringOverview: false,
    needsScroll: false,
  };

  const prefersReducedMotion = () =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const focusables = () => [skipBtn, prevBtn, nextBtn].filter((el) => !el.disabled);

  function updateDots() {
    dotEls.forEach((dot, idx) => {
      dot.classList.toggle('is-active', idx === state.stepIndex);
      dot.classList.toggle('is-done', idx < state.stepIndex);
    });
  }

  function renderStepContent() {
    const step = STEPS[state.stepIndex];
    progress.textContent = `第 ${state.stepIndex + 1} / ${STEPS.length} 步`;
    title.textContent = step.title;
    desc.textContent = step.text;
    prevBtn.disabled = state.stepIndex === 0;
    nextBtn.textContent = state.stepIndex === STEPS.length - 1 ? '完成' : '下一步';
    updateDots();
  }

  function setScrimRect(el, left, top, width, height) {
    el.style.left = `${Math.max(0, left)}px`;
    el.style.top = `${Math.max(0, top)}px`;
    el.style.width = `${Math.max(0, width)}px`;
    el.style.height = `${Math.max(0, height)}px`;
  }

  function scrollStepTargetIntoView() {
    const step = STEPS[state.stepIndex];
    const target = step ? document.querySelector(step.selector) : null;
    if (!target) return false;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return false;
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({
        block: 'nearest',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
    return true;
  }

  function scheduleAfterScroll() {
    schedulePosition();
    if (state.positionTimer) clearTimeout(state.positionTimer);
    state.positionTimer = setTimeout(() => {
      state.positionTimer = 0;
      schedulePosition();
    }, 280);
  }

  function position() {
    if (!state.isOpen) return;
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    const step = STEPS[state.stepIndex];
    let target = document.querySelector(step.selector);
    let rect = target ? target.getBoundingClientRect() : null;
    const visible = Boolean(
      rect &&
        rect.width > 1 &&
        rect.height > 1 &&
        rect.bottom > 0 &&
        rect.top < vh,
    );

    if (!visible && step.selector === '.overview-hero') {
      if (!state.ensuringOverview && typeof options.ensureOverview === 'function') {
        state.ensuringOverview = true;
        try {
          options.ensureOverview();
        } catch {
          /* ignore navigation errors */
        }
        schedulePosition();
        return;
      }
    }
    if (visible) state.ensuringOverview = false;
    if (visible && state.needsScroll) {
      state.needsScroll = false;
      scrollStepTargetIntoView();
      scheduleAfterScroll();
      return;
    }

    const cardW = card.offsetWidth;
    const cardH = card.offsetHeight;

    if (visible) {
      const pad = 8;
      const left = clamp(rect.left - pad, 0, vw);
      const top = clamp(rect.top - pad, 0, vh);
      const right = clamp(rect.right + pad, 0, vw);
      const bottom = clamp(rect.bottom + pad, 0, vh);
      const w = Math.max(0, right - left);
      const h = Math.max(0, bottom - top);

      setScrimRect(scrimTop, 0, 0, vw, top);
      setScrimRect(scrimRight, right, top, vw - right, h);
      setScrimRect(scrimBottom, 0, bottom, vw, vh - bottom);
      setScrimRect(scrimLeft, 0, top, left, h);

      outline.hidden = false;
      outline.style.left = `${left}px`;
      outline.style.top = `${top}px`;
      outline.style.width = `${w}px`;
      outline.style.height = `${h}px`;

      const margin = 12;
      const gap = 14;
      const centeredLeft = clamp(
        (left + right) / 2 - cardW / 2,
        margin,
        Math.max(margin, vw - cardW - margin),
      );
      const sideTop = clamp(
        (top + bottom) / 2 - cardH / 2,
        margin,
        Math.max(margin, vh - cardH - margin),
      );
      const candidates = [
        { left: centeredLeft, top: bottom + gap, placement: 'below' },
        { left: centeredLeft, top: top - cardH - gap, placement: 'above' },
        { left: right + gap, top: sideTop, placement: 'right' },
        { left: left - cardW - gap, top: sideTop, placement: 'left' },
      ];
      const fits = (c) => {
        if (c.left < margin || c.left + cardW > vw - margin) return false;
        if (c.top < margin || c.top + cardH > vh - margin) return false;
        // Keep the card clear of the spotlight cutout.
        return (
          c.left + cardW <= left ||
          c.left >= right ||
          c.top + cardH <= top ||
          c.top >= bottom
        );
      };
      let chosen = candidates.find(fits);
      if (!chosen) {
        const fallbackLeft = clamp(
          (vw - cardW) / 2,
          margin,
          Math.max(margin, vw - cardW - margin),
        );
        const fallbackTop = clamp(
          (vh - cardH) / 2,
          margin,
          Math.max(margin, vh - cardH - margin),
        );
        const overlapArea = (cand) => {
          const ox = Math.max(
            0,
            Math.min(cand.left + cardW, right) - Math.max(cand.left, left),
          );
          const oy = Math.max(
            0,
            Math.min(cand.top + cardH, bottom) - Math.max(cand.top, top),
          );
          return ox * oy;
        };
        const fallbackOptions = [
          { left: fallbackLeft, top: margin, placement: 'center' },
          {
            left: fallbackLeft,
            top: Math.max(margin, vh - cardH - margin),
            placement: 'center',
          },
          { left: fallbackLeft, top: fallbackTop, placement: 'center' },
        ];
        chosen = fallbackOptions.reduce((best, cand) =>
          overlapArea(cand) < overlapArea(best) ? cand : best,
        );
      }
      card.style.left = `${Math.round(chosen.left)}px`;
      card.style.top = `${Math.round(chosen.top)}px`;
      card.dataset.placement = chosen.placement;
    } else {
      // Fallback when a target is hidden or missing: cover everything and center the card.
      setScrimRect(scrimTop, 0, 0, vw, vh);
      setScrimRect(scrimRight, 0, 0, 0, 0);
      setScrimRect(scrimBottom, 0, 0, 0, 0);
      setScrimRect(scrimLeft, 0, 0, 0, 0);
      outline.hidden = true;
      const left = clamp((vw - cardW) / 2, 12, Math.max(12, vw - cardW - 12));
      const top = clamp((vh - cardH) / 2, 12, Math.max(12, vh - cardH - 12));
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
      card.dataset.placement = 'center';
    }
  }

  function schedulePosition() {
    if (!state.isOpen || state.positionRaf) return;
    state.positionRaf = requestAnimationFrame(() => {
      state.positionRaf = 0;
      position();
    });
  }

  function goTo(index) {
    const next = clamp(index, 0, STEPS.length - 1);
    if (next === state.stepIndex) return;
    state.stepIndex = next;
    renderStepContent();
    if (STEPS[next].selector === '.overview-hero') state.ensuringOverview = false;
    state.needsScroll = true;
    if (scrollStepTargetIntoView()) state.needsScroll = false;
    scheduleAfterScroll();
  }

  function next() {
    if (state.stepIndex >= STEPS.length - 1) {
      close();
      return;
    }
    goTo(state.stepIndex + 1);
  }

  function prev() {
    if (state.stepIndex <= 0) return;
    goTo(state.stepIndex - 1);
  }

  function close({ restoreFocus = true } = {}) {
    if (!state.isOpen) return;
    state.isOpen = false;
    if (state.positionRaf) {
      cancelAnimationFrame(state.positionRaf);
      state.positionRaf = 0;
    }
    if (state.positionTimer) {
      clearTimeout(state.positionTimer);
      state.positionTimer = 0;
    }
    state.needsScroll = false;
    saveTourState({ dismissed: true, version: 1 });
    root.hidden = true;
    document.body.classList.remove('tour-open');
    setBackgroundInert(false);
    state.ensuringOverview = false;
    if (restoreFocus) {
      const target =
        state.trigger && document.contains(state.trigger)
          ? state.trigger
          : state.lastFocus && document.contains(state.lastFocus) && state.lastFocus !== document.body
            ? state.lastFocus
            : null;
      if (target && typeof target.focus === 'function') {
        setTimeout(() => target.focus(), 20);
      }
    }
  }

  function open({ trigger = null, startStep = 0 } = {}) {
    if (state.isOpen) {
      state.stepIndex = clamp(startStep, 0, STEPS.length - 1);
      renderStepContent();
      state.needsScroll = true;
      if (scrollStepTargetIntoView()) state.needsScroll = false;
      scheduleAfterScroll();
      return;
    }
    state.isOpen = true;
    state.trigger = trigger || (document.activeElement !== document.body ? document.activeElement : null);
    state.lastFocus = state.trigger || document.activeElement;
    state.stepIndex = clamp(startStep, 0, STEPS.length - 1);
    state.ensuringOverview = false;
    renderStepContent();
    root.hidden = false;
    document.body.classList.add('tour-open');
    setBackgroundInert(true);
    state.needsScroll = true;
    if (scrollStepTargetIntoView()) state.needsScroll = false;
    scheduleAfterScroll();
    requestAnimationFrame(() => {
      if (!state.isOpen) return;
      position();
      card.focus({ preventScroll: true });
    });
  }

  skipBtn.addEventListener('click', () => close());
  prevBtn.addEventListener('click', () => prev());
  nextBtn.addEventListener('click', () => next());
  for (const scrim of scrims) {
    scrim.addEventListener('click', () => close());
  }

  document.addEventListener('keydown', (e) => {
    if (!state.isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      next();
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prev();
      return;
    }
    if (e.key === 'Enter') {
      const tag = e.target && e.target.tagName;
      if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT') return;
      e.preventDefault();
      next();
      return;
    }
    if (e.key === 'Tab') {
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        card.focus();
        return;
      }
      const active = document.activeElement;
      const first = items[0];
      const last = items[items.length - 1];
      if (!card.contains(active) || active === card) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }
      if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  window.addEventListener('resize', schedulePosition);
  window.addEventListener('scroll', schedulePosition, true);

  const triggerButton = document.getElementById('open-tour');
  if (triggerButton) {
    triggerButton.setAttribute('aria-haspopup', 'dialog');
    triggerButton.addEventListener('click', () => {
      open({ trigger: triggerButton, startStep: 0 });
    });
  }

  let autoTimer = null;
  const initialTour = saveTourState(loadTourState());
  if (!initialTour.dismissed) {
    autoTimer = setTimeout(() => {
      if (loadTourState().dismissed) return;
      if (!state.isOpen) open({ trigger: null, startStep: 0 });
    }, 450);
  }

  return {
    open: (opts = {}) => open(opts),
    close,
    isOpen: () => state.isOpen,
    destroy: () => {
      if (autoTimer) clearTimeout(autoTimer);
      if (state.positionRaf) cancelAnimationFrame(state.positionRaf);
      if (state.positionTimer) clearTimeout(state.positionTimer);
      setBackgroundInert(false);
    },
  };
}
