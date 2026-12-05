import Lenis from 'lenis';

// Configuration
const TOTAL_FRAMES = 59;
const CONCURRENT_DOWNLOADS = 8;
const KEYFRAME_STEP = 5; // Stride for instant responsiveness across the timeline

// DOM Elements
const canvas = document.getElementById('scroll-canvas');
const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
const preloader = document.getElementById('preloader');
const loaderPercent = document.getElementById('loader-percent');
const loaderProgress = document.getElementById('loader-progress');
const spinnerBar = document.getElementById('spinner-bar');
const loaderStatus = document.getElementById('loader-status');
const scrollIndicator = document.getElementById('scroll-indicator');
const badgeFrame = document.getElementById('badge-frame');
const canvasContainer = document.getElementById('canvas-container');
const heroScrollTrack = document.getElementById('hero-scroll-track');

// State
const images = new Array(TOTAL_FRAMES);
const loadedStatus = new Array(TOTAL_FRAMES).fill(false);
let loadedCount = 0;
let keyframesLoadedCount = 0;
const targetKeyframesCount = Math.ceil(TOTAL_FRAMES / KEYFRAME_STEP);
let isPreloaderHidden = false;

// Scroll & Lerp Physics
let targetProgress = 0;
let currentProgress = 0;
const LERP_FACTOR = 0.085; // Butter-smooth inertia
let lastRenderedIndex = -1;
let needsRedraw = true;

// Initialize Lenis Smooth Scroll
const lenis = new Lenis({
  duration: 1.25,
  easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
  smoothWheel: true,
  touchMultiplier: 1.6,
});

function updateTargetProgress() {
  if (heroScrollTrack) {
    const rect = heroScrollTrack.getBoundingClientRect();
    const scrollableDistance = rect.height - window.innerHeight;
    if (scrollableDistance > 0) {
      const progress = -rect.top / scrollableDistance;
      targetProgress = Math.max(0, Math.min(1, progress));
    } else {
      targetProgress = 0;
    }
  } else {
    const scrollY = lenis.scroll !== undefined ? lenis.scroll : window.scrollY;
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    if (maxScroll > 0) {
      targetProgress = Math.max(0, Math.min(1, scrollY / maxScroll));
    } else {
      targetProgress = 0;
    }
  }

  const currentScrollY = window.scrollY || window.pageYOffset;
  if (scrollIndicator) {
    if (currentScrollY > 40) {
      scrollIndicator.classList.add('hidden');
    } else {
      scrollIndicator.classList.remove('hidden');
    }
  }
}

// Window Resize & Retina / HiDPI Canvas Scaling
function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const displayWidth = canvas.clientWidth || window.innerWidth;
  const displayHeight = canvas.clientHeight || window.innerHeight;

  const targetW = Math.round(displayWidth * dpr);
  const targetH = Math.round(displayHeight * dpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
    needsRedraw = true;
  }
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// Frame URL Helper - loads every 2nd frame across the 118-frame sequence for 50%+ lightweight performance
function getFrameUrl(index) {
  const actualFrameNumber = index === TOTAL_FRAMES - 1 ? 118 : 1 + index * 2;
  const num = String(actualFrameNumber).padStart(6, '0');
  return `/assets/frames3/frame_${num}.png`;
}

// Draw Image with "object-fit: cover" mathematics
function renderImageToCanvas(img) {
  if (!img || !img.complete || img.naturalWidth === 0) return;

  const cWidth = canvas.width;
  const cHeight = canvas.height;
  const imgWidth = img.naturalWidth;
  const imgHeight = img.naturalHeight;

  const canvasRatio = cWidth / cHeight;
  const imgRatio = imgWidth / imgHeight;

  let drawWidth, drawHeight, offsetX, offsetY;

  if (canvasRatio > imgRatio) {
    drawWidth = cWidth;
    drawHeight = cWidth / imgRatio;
    offsetX = 0;
    offsetY = (cHeight - drawHeight) / 2;
  } else {
    drawHeight = cHeight;
    drawWidth = cHeight * imgRatio;
    offsetX = (cWidth - drawWidth) / 2;
    offsetY = 0;
  }

  ctx.drawImage(img, offsetX, offsetY, drawWidth, drawHeight);
}

// Find closest loaded frame if desired frame is still downloading
function getBestAvailableFrame(targetIndex) {
  if (loadedStatus[targetIndex] && images[targetIndex]) {
    return { frame: images[targetIndex], index: targetIndex };
  }

  for (let offset = 1; offset < TOTAL_FRAMES; offset++) {
    const prev = targetIndex - offset;
    if (prev >= 0 && loadedStatus[prev] && images[prev]) {
      return { frame: images[prev], index: prev };
    }
    const next = targetIndex + offset;
    if (next < TOTAL_FRAMES && loadedStatus[next] && images[next]) {
      return { frame: images[next], index: next };
    }
  }

  return { frame: null, index: -1 };
}

// Draw Frame by Index
function drawFrame(targetIndex) {
  const { frame } = getBestAvailableFrame(targetIndex);
  if (frame) {
    renderImageToCanvas(frame);
    lastRenderedIndex = targetIndex;

    if (badgeFrame) {
      const currentNumStr = String(targetIndex + 1).padStart(3, '0');
      badgeFrame.textContent = `FRAME ${currentNumStr} / ${TOTAL_FRAMES}`;
    }
  }
}

// Update preloader UI
function updateLoaderUI() {
  const percent = Math.min(100, Math.round((loadedCount / TOTAL_FRAMES) * 100));
  loaderPercent.textContent = `${percent}%`;
  loaderProgress.style.width = `${percent}%`;

  if (spinnerBar) {
    const circumference = 125.6;
    const offset = circumference - (percent / 100) * circumference;
    spinnerBar.style.strokeDashoffset = offset;
  }

  // Once keyframes + frame 0 are loaded, the site is ready and preloader fades smoothly
  if (!isPreloaderHidden && (keyframesLoadedCount >= targetKeyframesCount || percent >= 15)) {
    isPreloaderHidden = true;
    loaderStatus.textContent = 'READY';
    setTimeout(() => {
      preloader.classList.add('loaded');
    }, 250);
  }
}

// Concurrent Prioritized Frame Loader
class FrameLoader {
  constructor() {
    this.queue = [];
    this.activeWorkers = 0;
    this.maxWorkers = CONCURRENT_DOWNLOADS;
  }

  loadSingleFrame(index, isKeyframe = false) {
    return new Promise((resolve) => {
      if (loadedStatus[index]) {
        resolve(images[index]);
        return;
      }

      const img = new Image();
      img.src = getFrameUrl(index);

      img.onload = () => {
        images[index] = img;
        loadedStatus[index] = true;
        loadedCount++;
        if (isKeyframe) keyframesLoadedCount++;

        updateLoaderUI();

        // If this is the active frame or nearby, trigger redraw
        const currentTargetIndex = Math.round(currentProgress * (TOTAL_FRAMES - 1));
        if (lastRenderedIndex === -1 || Math.abs(index - currentTargetIndex) <= 2) {
          needsRedraw = true;
        }

        resolve(img);
      };

      img.onerror = () => {
        resolve(null);
      };
    });
  }

  enqueue(indices) {
    indices.forEach((idx) => {
      if (!this.queue.includes(idx) && !loadedStatus[idx]) {
        this.queue.push(idx);
      }
    });
    this.processQueue();
  }

  prioritizeAround(centerIndex) {
    this.queue.sort((a, b) => Math.abs(a - centerIndex) - Math.abs(b - centerIndex));
    this.processQueue();
  }

  async processQueue() {
    while (this.activeWorkers < this.maxWorkers && this.queue.length > 0) {
      const nextIndex = this.queue.shift();
      if (loadedStatus[nextIndex]) continue;

      this.activeWorkers++;
      this.loadSingleFrame(nextIndex).finally(() => {
        this.activeWorkers--;
        this.processQueue();
      });
    }
  }

  async start() {
    // 1. Immediately fetch Frame 0 and render it for instant initial visual
    await this.loadSingleFrame(0, true);
    drawFrame(0);

    // 2. Fetch keyframe strides (every 5th frame) across the whole sequence
    const keyframeIndices = [];
    for (let i = KEYFRAME_STEP; i < TOTAL_FRAMES; i += KEYFRAME_STEP) {
      keyframeIndices.push(i);
    }
    if (!keyframeIndices.includes(TOTAL_FRAMES - 1)) {
      keyframeIndices.push(TOTAL_FRAMES - 1);
    }

    await Promise.all(
      keyframeIndices.map((idx) => this.loadSingleFrame(idx, true))
    );

    // 3. Enqueue all remaining frames with proximity priority to start
    const remainingIndices = [];
    for (let i = 0; i < TOTAL_FRAMES; i++) {
      if (!loadedStatus[i]) {
        remainingIndices.push(i);
      }
    }

    const currentTargetIndex = Math.round(currentProgress * (TOTAL_FRAMES - 1));
    remainingIndices.sort((a, b) => Math.abs(a - currentTargetIndex) - Math.abs(b - currentTargetIndex));
    this.enqueue(remainingIndices);
  }
}

const frameLoader = new FrameLoader();
frameLoader.start();

// Priority reprioritization on scroll
let scrollDebounce;
window.addEventListener('scroll', () => {
  clearTimeout(scrollDebounce);
  scrollDebounce = setTimeout(() => {
    const currentIndex = Math.round(currentProgress * (TOTAL_FRAMES - 1));
    frameLoader.prioritizeAround(currentIndex);
  }, 80);
}, { passive: true });

// Main Animation Loop with Easing & Smooth Physics
function renderLoop(time) {
  lenis.raf(time);
  updateTargetProgress();

  // Linear Interpolation (Lerp) towards target scroll progress
  currentProgress += (targetProgress - currentProgress) * LERP_FACTOR;

  // Snap when close enough
  if (Math.abs(targetProgress - currentProgress) < 0.00004) {
    currentProgress = targetProgress;
  }

  // Calculate target frame
  const frameIndex = Math.min(
    TOTAL_FRAMES - 1,
    Math.max(0, Math.round(currentProgress * (TOTAL_FRAMES - 1)))
  );

  // Redraw if frame index changed or canvas resized
  if (frameIndex !== lastRenderedIndex || needsRedraw) {
    drawFrame(frameIndex);
    needsRedraw = false;
  }

  // Contain canvas visibility strictly to Hero area to avoid bleed behind lower sections
  if (canvasContainer) {
    if (heroScrollTrack) {
      const rect = heroScrollTrack.getBoundingClientRect();
      if (rect.bottom <= 0) {
        if (canvasContainer.style.visibility !== 'hidden') {
          canvasContainer.style.visibility = 'hidden';
        }
      } else {
        if (canvasContainer.style.visibility !== 'visible') {
          canvasContainer.style.visibility = 'visible';
        }
      }
    } else {
      const scrollY = window.scrollY || window.pageYOffset;
      if (scrollY > window.innerHeight * 1.1) {
        if (canvasContainer.style.visibility !== 'hidden') {
          canvasContainer.style.visibility = 'hidden';
        }
      } else {
        if (canvasContainer.style.visibility !== 'visible') {
          canvasContainer.style.visibility = 'visible';
        }
      }
    }
  }

  requestAnimationFrame(renderLoop);
}

// Smooth Anchor Scrolling via Lenis
document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
  anchor.addEventListener('click', (e) => {
    const href = anchor.getAttribute('href');
    if (href && href !== '#') {
      if (href === '#hero') {
        e.preventDefault();
        lenis.scrollTo(0, { duration: 1.4 });
        return;
      }
      const target = document.querySelector(href);
      if (target) {
        e.preventDefault();
        lenis.scrollTo(target, { offset: -60, duration: 1.4 });
      }
    }
  });
});

// Floating Back to Top Button
const backToTopBtn = document.getElementById('back-to-top');
if (backToTopBtn) {
  window.addEventListener('scroll', () => {
    if (window.scrollY > 500) {
      backToTopBtn.classList.add('visible');
    } else {
      backToTopBtn.classList.remove('visible');
    }
  }, { passive: true });

  backToTopBtn.addEventListener('click', () => {
    lenis.scrollTo(0, { duration: 1.6 });
  });
}

// Live Mumbai Time Clock (IST - UTC+5:30)
function updateMumbaiTime() {
  const timeElem = document.getElementById('footer-live-time');
  if (!timeElem) return;
  try {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    timeElem.textContent = `${timeStr} IST`;
  } catch (err) {
    const fallback = new Date().toLocaleTimeString('en-GB', { hour12: false });
    timeElem.textContent = `${fallback} IST`;
  }
}
setInterval(updateMumbaiTime, 1000);
updateMumbaiTime();

// Ambient Cursor Glow Follower (Desktop only)
const cursorGlow = document.getElementById('cursor-glow');
if (cursorGlow && window.matchMedia('(pointer: fine)').matches) {
  window.addEventListener('mousemove', (e) => {
    cursorGlow.style.left = `${e.clientX}px`;
    cursorGlow.style.top = `${e.clientY}px`;
  }, { passive: true });
}

// Interactive Direct Message Form
// const contactForm = document.getElementById('contact-page-form');
// if (contactForm) {
//   contactForm.addEventListener('submit', (e) => {
//     e.preventDefault();
//     const nameInput = document.getElementById('form-name');
//     const name = nameInput ? nameInput.value.trim() : '';

//     showToast(`Thank you ${name ? name : ''}! Your message has been sent. 🚀`);
//     contactForm.reset();
//   });
// }

// Interactive Skill Highlighting on Projects
document.querySelectorAll('.skill-tag').forEach((tag) => {
  const skillKey = tag.getAttribute('data-skill');
  if (!skillKey) return;

  tag.addEventListener('mouseenter', () => {
    document.querySelectorAll('.project-card').forEach((card) => {
      const skills = card.getAttribute('data-skills') || '';
      if (skills.includes(skillKey)) {
        card.style.borderColor = 'var(--red-bright)';
        card.style.boxShadow = '0 0 25px rgba(255, 42, 64, 0.45)';
        card.style.transform = 'translateY(-4px)';
      }
    });
  });

  tag.addEventListener('mouseleave', () => {
    document.querySelectorAll('.project-card').forEach((card) => {
      card.style.borderColor = '';
      card.style.boxShadow = '';
      card.style.transform = '';
    });
  });
});

// Copy Email Micro-interaction with Toast
const toast = document.getElementById('toast');
let toastTimer;
function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('show');
  }, 2600);
}

document.querySelectorAll('a[href^="mailto:"]').forEach((mailLink) => {
  mailLink.addEventListener('click', (e) => {
    const email = mailLink.getAttribute('href').replace('mailto:', '');
    if (navigator.clipboard) {
      navigator.clipboard.writeText(email).then(() => {
        showToast(`Email copied: ${email} 📋`);
      }).catch(() => { });
    }
  });
});

// Project Case Study Modal Data & Handlers
const projectData = [
  {
    num: '01',
    title: 'TUBA FRAGRANCES',
    category: 'E-COMMERCE • CUSTOM UI/CSS • PRODUCTION',
    desc: 'Built and maintain a mobile-first fragrance e-commerce storefront featuring custom category architecture (Branded Attar, Gift Sets, Under ₹500), multi-size variant logic (3ml, 6ml, 8ml), and streamlined checkout UX.',
    tags: ['E-Commerce', 'Custom UI/CSS', 'Variant Logic', 'Production'],
    liveUrl: 'https://tubafragrances.com'
  },
  {
    num: '02',
    title: 'EDUZY ADMISSIONS PLATFORM',
    category: 'EDTECH • CONVERSION UI • LEAD GENERATION',
    desc: 'Engineered a high-trust admission advisory platform for Indian and abroad counselling. Structured multi-path course navigation across 15+ tracks, sticky counselling triggers, and frictionless student lead capture flows.',
    tags: ['EdTech', 'Lead Generation', 'Conversion UI', 'Admissions Platform'],
    liveUrl: 'https://shop.eduzy.in'
  },
  {
    num: '03',
    title: 'ORCHIDS CARE STOREFRONT',
    category: 'B2B CATALOG • MODERN UI • E-COMMERCE',
    desc: 'Developed a structured product catalog and storefront for commercial air and washroom automation systems. Built multi-category product filtering, quick-connect inquiry triggers, and trust-focused conversion blocks.',
    tags: ['B2B Catalog', 'Modern UI', 'E-Commerce', 'Product Filtering'],
    liveUrl: 'https://getorchidscare.com'
  },
  {
    num: '04',
    title: 'ORCHIDS INTERNATIONAL PORTAL',
    category: 'LIVE PRODUCTION • FORM DEBUGGING • MAINTENANCE',
    desc: 'Ongoing technical operations, quick-enquiry form debugging, floating WhatsApp/call lead integrations, and zero-downtime production maintenance for a live B2B industrial equipment catalog.',
    tags: ['Live Production', 'Form Debugging', 'Maintenance', 'Lead Integration'],
    liveUrl: 'https://orchids.net.in'
  },
  {
    num: '05',
    title: 'SCROLL-DRIVEN CANVAS ENGINE',
    category: 'HTML5 CANVAS • VANILLA JS • PERFORMANCE',
    desc: 'Engineered a 60fps scroll-scrubbed frame sequence prototype using HTML5 Canvas, asynchronous image preloading with fallback handling, and requestAnimationFrame scroll synchronization.',
    tags: ['HTML5 Canvas', 'Vanilla JS', 'Performance', 'Scroll Animation'],
    liveUrl: 'https://try-portfolio-beige.vercel.app/'
  }
];

const modalBackdrop = document.getElementById('project-modal');
const modalClose = document.getElementById('modal-close');
const modalNum = document.getElementById('modal-num');
const modalTitle = document.getElementById('modal-title');
const modalCategory = document.getElementById('modal-category');
const modalDesc = document.getElementById('modal-description');
const modalTags = document.getElementById('modal-tags');
const modalLiveBtn = document.getElementById('modal-live-btn');

function openProjectModal(index) {
  const data = projectData[index];
  if (!data || !modalBackdrop) return;

  modalNum.textContent = data.num;
  modalTitle.textContent = data.title;
  modalCategory.textContent = data.category;
  modalDesc.textContent = data.desc;

  modalTags.innerHTML = '';
  data.tags.forEach((tag) => {
    const span = document.createElement('span');
    span.className = 'modal-tag';
    span.textContent = tag;
    modalTags.appendChild(span);
  });

  if (modalLiveBtn) {
    if (data.liveUrl) {
      modalLiveBtn.href = data.liveUrl;
      modalLiveBtn.style.display = 'inline-flex';
    } else {
      modalLiveBtn.style.display = 'none';
    }
  }

  modalBackdrop.classList.add('open');
  modalBackdrop.setAttribute('aria-hidden', 'false');
  lenis.stop(); // Stop scroll when modal open
}

function closeProjectModal() {
  if (!modalBackdrop) return;
  modalBackdrop.classList.remove('open');
  modalBackdrop.setAttribute('aria-hidden', 'true');
  lenis.start(); // Resume smooth scroll
}

document.querySelectorAll('.project-card').forEach((card, idx) => {
  const pIdx = parseInt(card.getAttribute('data-project-index') ?? idx, 10);
  const openCard = (event) => {
    if (event.target.closest('a')) return;
    openProjectModal(pIdx);
  };
  card.addEventListener('click', openCard);
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openProjectModal(pIdx);
    }
  });
});

if (modalClose) {
  modalClose.addEventListener('click', closeProjectModal);
}

if (modalBackdrop) {
  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) {
      closeProjectModal();
    }
  });
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeProjectModal();
  }
});

const modalCta = document.getElementById('modal-cta-btn');
if (modalCta) {
  modalCta.addEventListener('click', () => {
    closeProjectModal();
    const contactSec = document.getElementById('contact');
    if (contactSec) {
      lenis.scrollTo(contactSec, { offset: -40, duration: 1.4 });
    }
  });
}

// Header Scroll Effect & Active Section Spy
const siteHeader = document.getElementById('site-header');
const navLinks = document.querySelectorAll('.nav-link');
const sections = document.querySelectorAll('section[id]');

function updateNavOnScroll() {
  const scrollY = window.scrollY;

  // Header background on scroll
  if (siteHeader) {
    if (scrollY > 40) {
      siteHeader.classList.add('scrolled');
    } else {
      siteHeader.classList.remove('scrolled');
    }
  }

  // Active section spy
  let currentSectionId = '';
  sections.forEach((section) => {
    let sectionTop = section.offsetTop - 120;
    let sectionHeight = section.offsetHeight;
    if (section.id === 'hero' && heroScrollTrack) {
      sectionTop = heroScrollTrack.offsetTop - 120;
      sectionHeight = heroScrollTrack.offsetHeight;
    }
    if (scrollY >= sectionTop && scrollY < sectionTop + sectionHeight) {
      currentSectionId = section.getAttribute('id');
    }
  });

  if (currentSectionId) {
    navLinks.forEach((link) => {
      if (link.getAttribute('data-nav') === currentSectionId) {
        link.classList.add('active');
      } else {
        link.classList.remove('active');
      }
    });
  }
}

window.addEventListener('scroll', updateNavOnScroll, { passive: true });

// Mobile Drawer Navigation
const mobileToggle = document.getElementById('mobile-toggle');
const mobileDrawer = document.getElementById('mobile-drawer');

if (mobileToggle && mobileDrawer) {
  function toggleMobileMenu() {
    const isOpen = mobileToggle.classList.contains('open');
    if (isOpen) {
      mobileToggle.classList.remove('open');
      mobileDrawer.classList.remove('open');
      mobileToggle.setAttribute('aria-expanded', 'false');
      mobileDrawer.setAttribute('aria-hidden', 'true');
      lenis.start();
    } else {
      mobileToggle.classList.add('open');
      mobileDrawer.classList.add('open');
      mobileToggle.setAttribute('aria-expanded', 'true');
      mobileDrawer.setAttribute('aria-hidden', 'false');
      lenis.stop();
    }
  }

  mobileToggle.addEventListener('click', toggleMobileMenu);

  document.querySelectorAll('.mobile-nav-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const href = link.getAttribute('href');
      toggleMobileMenu();
      if (href) {
        if (href === '#hero') {
          setTimeout(() => {
            lenis.scrollTo(0, { duration: 1.4 });
          }, 150);
          return;
        }
        const target = document.querySelector(href);
        if (target) {
          setTimeout(() => {
            lenis.scrollTo(target, { offset: -70, duration: 1.4 });
          }, 150);
        }
      }
    });
  });
}

// Project Category Filters
const filterPills = document.querySelectorAll('.filter-pill');
const projectCards = document.querySelectorAll('.project-card');

filterPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    filterPills.forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');

    const filter = pill.getAttribute('data-filter') || 'all';

    projectCards.forEach((card) => {
      const categories = (card.getAttribute('data-category') || '').toLowerCase().split(/\s+/);
      if (filter === 'all' || categories.includes(filter.toLowerCase())) {
        card.style.display = 'flex';
        setTimeout(() => {
          card.style.opacity = '1';
          card.style.transform = 'translateY(0) scale(1)';
        }, 10);
      } else {
        card.style.opacity = '0';
        card.style.transform = 'translateY(15px) scale(0.96)';
        setTimeout(() => {
          card.style.display = 'none';
        }, 250);
      }
    });
  });
});

requestAnimationFrame(renderLoop);
