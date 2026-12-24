/* Seamless photo track, quiet autoplay and native photo-viewer clicks. */
(() => {
  'use strict';
  // The first authored photo may already be on screen when published photos replace it.
  const authored = document.querySelector('.home-slide-track [data-home-slide]');
  let introStarted = performance.now();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',() => { introStarted = performance.now(); },{once:true});
  const start = () => {
    const hero = document.querySelector('.home-hero');
    const track = hero?.querySelector('.home-slide-track');
    if (!track) return;
    const viewport = hero.querySelector('.home-hero-slides');
    const slides = [...track.querySelectorAll('[data-home-slide]')];
    const controls = [...hero.querySelectorAll('[data-home-select]')];
    const rail = hero.querySelector('.home-photo-rail');
    const label = hero.querySelector('[data-home-photo-label]');
    const counter = hero.querySelector('[data-home-counter]');
    const status = hero.querySelector('[data-home-status]');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const mobilePhoto = matchMedia('(max-width:1100px)');
    const labels = slides.map(slide => slide.dataset.label);
    const nextButton = hero.querySelector('[data-showcase-next]');
    const nextImage = hero.querySelector('[data-showcase-preview]');
    const nextTitle = hero.querySelector('[data-showcase-next-title]');
    const collection = hero.querySelector('[data-showcase-collection]');
    const detail = hero.querySelector('[data-showcase-detail]');
    const ambient = hero.querySelector('[data-showcase-ambient]');
    const interval = 4800;
    const imageTimeout = 10000;
    const count = slides.length;
    if (count < 2 || !controls.length) return;
    const categoryOf = index => slides[index].dataset.category;
    const controlFor = index => controls.find(button => button.dataset.homeCategory === categoryOf(index));
    const progressBars = new Map(controls.map(button => [button,button.querySelector('.showcase-tab-progress')]));
    const canAnimate = element => !reduce.matches && typeof element?.animate === 'function';
    const easing = 'cubic-bezier(.22,.7,.2,1)';
    /* Text and previews dissolve through a short-lived inert copy instead of switching in one frame. */
    const dissolveContent = (element,update) => {
      if (!canAnimate(element) || !element.parentElement) { update(); return; }
      element.parentElement.querySelectorAll(':scope > .showcase-swap-out').forEach(copy => copy.remove());
      const copy = element.cloneNode(true);
      [copy,...copy.querySelectorAll('*')].forEach(node => [...node.attributes].forEach(attribute => {
        if (attribute.name === 'id' || attribute.name.startsWith('data-')) node.removeAttribute(attribute.name);
      }));
      copy.classList.add('showcase-swap-out');
      copy.setAttribute('aria-hidden','true');
      copy.style.cssText += `;left:${element.offsetLeft}px;top:${element.offsetTop}px;width:${element.offsetWidth}px;height:${element.offsetHeight}px`;
      element.after(copy);
      update();
      const play = () => {
        copy.animate([{opacity:1},{opacity:0}],{duration:420,easing,fill:'forwards'}).onfinish = () => copy.remove();
        element.animate([{opacity:0},{opacity:1}],{duration:520,easing});
      };
      // An image copy covers its replacement until that replacement is decoded.
      if (element.tagName === 'IMG' && element.decode) element.decode().then(play,play);
      else play();
    };

    /* Clones are inert divs: no duplicate IDs or viewer data attributes. */
    const clone = (slide,index) => {
      const element = slide.cloneNode(true);
      element.removeAttribute('id');
      element.removeAttribute('data-home-slide');
      element.classList.remove('is-active');
      element.classList.add('home-slide-clone');
      element.dataset.homeClone = String(index);
      element.setAttribute('aria-hidden','true');
      element.inert = true;
      element.querySelectorAll('*').forEach(child => {
        ['id','data-photo','data-caption','fetchpriority'].forEach(name => child.removeAttribute(name));
        if (child.tagName === 'BUTTON') child.tabIndex = -1;
        if (child.tagName === 'IMG') { child.alt = ''; child.draggable = false; child.loading = 'lazy'; child.decoding = 'async'; child.setAttribute('fetchpriority','low'); }
      });
      return element;
    };
    track.prepend(clone(slides[count-1],count-1));
    track.append(clone(slides[0],0));
    slides.forEach(slide => { slide.querySelectorAll('img').forEach(image => image.draggable = false); });
    const clones = [...track.querySelectorAll('[data-home-clone]')];
    const photoElements = slides.map((slide,index) => [slide,...clones.filter(element => Number(element.dataset.homeClone) === index)]);
    const motionImages = photoElements.map(elements => elements.flatMap(element => [...element.querySelectorAll('img')]));
    const photoClocks = slides.map(() => 0);
    const decoded = new WeakMap();
    // CSS chooses the visible wrapper; picture/srcset chooses that image's currentSrc.
    const visibleImages = index => photoElements[index].flatMap(element => [...element.querySelectorAll('.showcase-photo img')].filter(image => image.getClientRects().length > 0));
    const sourceOf = image => image.currentSrc || image.src;
    const imageReady = image => {
      const cached = decoded.get(image);
      return image.complete && image.naturalWidth > 0 && cached?.ready && cached.source === sourceOf(image);
    };
    const decodeImage = image => {
      // Neighbours must start loading before native lazy-loading brings them on screen.
      image.loading = 'eager';
      if (imageReady(image)) return Promise.resolve(true);
      const source = sourceOf(image);
      const cached = decoded.get(image);
      if (cached?.source === source && cached.pending) return cached.pending;
      const record = {source,ready:false,pending:null,timedOut:false};
      record.pending = new Promise(resolve => {
        let settled = false;
        const finish = ready => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          record.pending = null;
          resolve(ready);
        };
        // A stalled network/decode request must not lock the whole carousel.
        const timeout = setTimeout(() => { record.timedOut = true; finish(false); },imageTimeout);
        Promise.resolve().then(() => image.decode ? image.decode() : undefined).then(() => {
          record.source = sourceOf(image);
          record.ready = image.complete && image.naturalWidth > 0;
          if (record.ready && record.timedOut) { record.timedOut = false; restoreImage(image); }
          finish(record.ready);
        },() => finish(false));
      });
      decoded.set(image,record);
      return record.pending;
    };
    const prepareSlide = index => {
      const images = visibleImages(index);
      return Promise.all(images.map(decodeImage)).then(results => {
        if (images.some(image => decoded.get(image)?.timedOut)) markUnavailable(index);
        return results.every(Boolean);
      });
    };
    const slideReady = index => visibleImages(index).every(imageReady);
    // Decode the neighbours while the current photograph is being viewed.
    const warmNeighbours = () => [active,nextAvailable(active),nextAvailable(active,-1)].forEach(index => {
      if (index !== null) prepareSlide(index);
    });

    let active = 0, physical = 1, elapsed = 0, photoElapsed = 0, lastTick = 0;
    let focused = false, visible = true, keyboardNavigation = false;
    let introPending = !reduce.matches;
    let moving = false, pending = null, preparing = null, drag = null, suppressUntil = 0;
    let fadeLayer = null, fadeAnimation = null;
    let presented = -1, presentationManual = false;
    let frame = 0, fallback = 0, autoTimer = 0, deadline = 0, remaining = interval;
    const unavailable = new Set();
    const nextAvailable = (from,direction = 1) => {
      for (let step = 1; step <= count; step++) {
        const index = (from+direction*step+count*2)%count;
        if (!unavailable.has(index)) return index;
      }
      return null;
    };
    const blockReason = () => {
      if (document.hidden) return 'background';
      if (!visible) return 'offscreen';
      if (moving) return 'transition';
      if (preparing) return 'loading';
      if (drag) return 'gesture';
      if (document.body.classList.contains('menu-open')) return 'menu';
      if (document.querySelector('dialog[open]')) return 'viewer';
      return '';
    };
    const canMovePhoto = () => !introPending && !blockReason() && !reduce.matches;
    const stopAuto = (preserve = true) => {
      clearTimeout(autoTimer); autoTimer = 0;
      if (preserve && deadline) remaining = Math.max(0,deadline-performance.now());
      deadline = 0;
    };
    const scheduleAuto = () => {
      const reason = blockReason() || (focused ? 'keyboard' : '') || (unavailable.size >= count-1 ? 'unavailable' : '');
      hero.dataset.autoplay = reason || 'playing';
      if (reason) { stopAuto(); return; }
      if (autoTimer) return;
      // A wall-clock timer advances the photos even when animation frames are throttled.
      deadline = performance.now()+remaining;
      autoTimer = setTimeout(() => {
        autoTimer = 0; deadline = 0; remaining = interval;
        if (blockReason() || focused) { sync(); return; }
        const next = nextAvailable(active);
        if (next !== null) go(next,false,1);
        else sync();
      },remaining);
    };
    const paint = () => {
      elapsed = interval-(deadline ? Math.max(0,deadline-performance.now()) : remaining);
      const progress = Math.min(1,Math.max(0,elapsed / interval));
      // Only the visible bar needs this value; setting it on the hero restyled every descendant each frame.
      const bar = progressBars.get(controlFor(active));
      const value = progress.toFixed(3);
      if (bar && bar.style.getPropertyValue('--home-slide-progress') !== value) bar.style.setProperty('--home-slide-progress',value);
      // A separate, continuous photo clock also keeps manual selections alive.
      const phase = (1-Math.cos(photoElapsed / 9000*Math.PI))/2;
      const direction = active % 2 ? -1 : 1;
      const amplitude = Number(slides[active].dataset.motion || .055);
      const mobile = mobilePhoto.matches;
      const zoom = (mobile ? 1.012 : 1.025) + phase * (mobile ? Math.min(amplitude,.018) : amplitude);
      const transform = `translate3d(${direction*(phase-.5)*(mobile ? .5 : 1.2)}%,${(phase-.5)*(mobile ? -.18 : -.5)}%,0) scale(${zoom})`;
      motionImages[active].forEach(image => image.style.transform = transform);
    };
    const stopClock = () => { cancelAnimationFrame(frame); frame = 0; lastTick = 0; };
    const sync = () => {
      stopClock();
      scheduleAuto();
      const playing = canMovePhoto();
      hero.classList.toggle('is-paused',!playing);

      if (playing) frame = requestAnimationFrame(tick);
      else paint();
    };
    const tick = now => {
      frame = 0;
      if (!canMovePhoto()) { lastTick = 0; return; }
      if (lastTick) {
        const delta = Math.min(now-lastTick,100);
        photoElapsed += delta;
        photoClocks[active] = photoElapsed;
      }
      lastTick = now;
      paint();
      frame = requestAnimationFrame(tick);
    };
    const position = (immediate = false) => {
      if (immediate) track.classList.add('is-resetting');
      track.style.transform = `translate3d(${-physical*100}%,0,0)`;
      if (immediate) { track.getBoundingClientRect(); track.classList.remove('is-resetting'); }
    };
    const revealControl = () => {
      const button = controlFor(active);
      if (!button) return;
      const left = button.offsetLeft - (rail.clientWidth-button.offsetWidth)/2;
      rail.scrollTo({left:Math.max(0,left),behavior:reduce.matches?'auto':'smooth'});
    };
    const mark = () => {
      slides.forEach((slide,index) => {
        const current = index === active;
        slide.classList.toggle('is-active',current);
        slide.setAttribute('aria-hidden',String(!current));
        slide.tabIndex = -1;
        slide.inert = !current;
      });
      controls.forEach(button => button.setAttribute('aria-pressed',String(button.dataset.homeCategory === categoryOf(active))));
      paint();
      revealControl();
      warmNeighbours();
    };
    // Keep the caption and destination with the displayed photograph until its move finishes.
    const present = manual => {
      if (presented === active) return;
      const replacing = presented >= 0;
      presented = active;
      const caption = () => {
        label.textContent = labels[active];
        collection.href = slides[active].dataset.route;
        collection.setAttribute('aria-label',`Bekijk de serie ${labels[active].toLowerCase()}`);
        detail.textContent = slides[active].dataset.detail;
      };
      hero.dataset.presentedCategory = categoryOf(active);
      if (replacing) dissolveContent(label.parentElement,caption);
      else caption();
      const upcoming = nextAvailable(active);
      if (upcoming !== null) {
        const preview = () => { nextImage.src = slides[upcoming].dataset.preview; };
        if (replacing) dissolveContent(nextImage,preview);
        else preview();
        nextImage.alt = `Voorbeeld uit de volgende serie: ${labels[upcoming].toLowerCase()}`;
        nextTitle.textContent = labels[upcoming];
        nextButton.setAttribute('aria-label',`Bekijk de volgende foto: ${labels[upcoming].toLowerCase()}`);
        hero.querySelector('.showcase-next-counter').textContent = String(upcoming+1).padStart(2,'0');
      }
      const ambienceSource = slides[active].dataset.ambient;
      if (ambient.getAttribute('src') !== ambienceSource) {
        const old = ambient.cloneNode();
        old.removeAttribute('data-showcase-ambient');
        old.classList.add('showcase-ambient-out');
        ambient.parentElement.querySelectorAll('.showcase-ambient-out').forEach(image => image.remove());
        ambient.parentElement.insertBefore(old,ambient);
        ambient.src = ambienceSource;
        const showAmbience = () => {
          if (!canAnimate(ambient)) { old.remove(); return; }
          ambient.animate([{opacity:0},{}],{duration:900,easing:'ease-out'});
          old.animate([{},{opacity:0}],{duration:1000,easing:'ease-out',fill:'forwards'}).onfinish = () => old.remove();
        };
        // Keep the previous colour until its replacement can really be painted.
        if (canAnimate(ambient) && ambient.decode) ambient.decode().then(showAmbience,showAmbience);
        else showAmbience();
      }
      if (counter) counter.textContent = `${String(active+1).padStart(2,'0')} / ${String(count).padStart(2,'0')}`;
      if (manual) status.textContent = `${active+1} van ${count}. ${labels[active]}.`;
    };
    const clearFade = (soft = false) => {
      const animation = fadeAnimation, layer = fadeLayer;
      fadeAnimation = null; fadeLayer = null;
      const opacity = soft && layer && canAnimate(layer) && typeof getComputedStyle === 'function' ? getComputedStyle(layer).opacity : null;
      if (animation) { animation.onfinish = null; animation.cancel?.(); }
      hero.classList.remove('is-photo-dissolving');
      if (opacity === null) { layer?.remove(); return; }
      // An interrupted dissolve finishes quickly from its current opacity. It no longer owns any state.
      layer.classList.replace('home-slide-transition','home-slide-leaving');
      layer.animate([{opacity},{opacity:0}],{duration:200,easing,fill:'forwards'}).onfinish = () => layer.remove();
    };
    const visualOffset = () => {
      if (!canAnimate(track) || typeof getComputedStyle !== 'function') return 0;
      return Number(getComputedStyle(track).transform.match(/matrix\(([^)]+)\)/)?.[1].split(',')[4]) || 0;
    };
    const finish = () => {
      clearTimeout(fallback);
      if (!moving) return;
      clearFade();
      if (physical === 0) { physical = count; position(true); }
      else if (physical === count+1) { physical = 1; position(true); }
      moving = false;
      track.classList.remove('is-moving');
      present(presentationManual);
      const next = pending;
      pending = null;
      if (next) go(next.index,next.manual,next.direction);
      else sync();
    };
    const beginMove = (immediate = false, outgoing = null) => {
      clearFade();
      // Automatic mobile changes and category jumps dissolve only photographs, not text or controls.
      // The old decoded frame stays above the new one until the fade is complete.
      const dissolve = !reduce.matches && !immediate && outgoing !== null && typeof slides[outgoing].animate === 'function';
      if (dissolve) {
        fadeLayer = clone(slides[outgoing],outgoing);
        fadeLayer.removeAttribute('data-home-clone');
        fadeLayer.classList.remove('home-slide-clone');
        fadeLayer.classList.add('home-slide-transition');
        fadeLayer.querySelectorAll('img').forEach(image => { image.loading = 'eager'; });
        viewport.append(fadeLayer);
        hero.classList.add('is-photo-dissolving');
        moving = true; track.classList.remove('is-moving');
        position(true); sync();
        fadeAnimation = fadeLayer.animate([{opacity:1},{opacity:0}],{duration:1050,easing:'cubic-bezier(.3,0,.2,1)',fill:'forwards'});
        fadeAnimation.onfinish = finish;
        fallback = setTimeout(finish,1200);
        return;
      }
      moving = !reduce.matches && !immediate;
      track.classList.toggle('is-moving',moving);
      position(reduce.matches || immediate);
      sync();
      if (moving) fallback = setTimeout(finish,1200);
      else { moving = true; finish(); }
    };
    const interruptTransition = () => {
      // Fresh input owns the carousel. Settle the incoming photo and its caption
      // before allowing a tap/swipe, and discard any stale decode continuation.
      pending = null;
      preparing = null;
      if (moving || fadeLayer) {
        clearTimeout(fallback);
        const before = visualOffset();
        clearFade(true);
        moving = false;
        physical = active+1;
        track.classList.remove('is-moving');
        position(true);
        // Glide on from where the interrupted slide was. The drag transform is added on top.
        const width = viewport.clientWidth;
        let offset = before && width ? before+physical*width : 0;
        if (Math.abs(offset) > width*1.5) offset -= Math.sign(offset)*count*width;
        if (Math.abs(offset) > 1 && Math.abs(offset) <= width*1.5) track.animate([{transform:`translateX(${offset}px)`},{transform:'translateX(0)'}],{duration:260,easing,composite:'add'});
        present(true);
      }
      introPending = false;
      stopAuto(false); remaining = interval;
      sync();
    };
    const go = (index,manual = false,direction = 0) => {
      if (index === null || index < 0 || index >= count || unavailable.has(index)) { sync(); return; }
      if (manual) { introPending = false; if (moving || fadeLayer || preparing) interruptTransition(); }
      if (moving) { pending = {index,manual,direction}; sync(); return; }
      if (index === active) { preparing = null; stopAuto(false); remaining = interval; position(); sync(); return; }
      if (!slideReady(index)) {
        if (preparing?.index === index) return;
        const request = {index,manual,direction};
        preparing = request;
        stopAuto(false); remaining = interval;
        // A slow connection keeps the current photo visible instead of sliding into a blank frame.
        if (manual) position();
        sync();
        prepareSlide(index).then(ready => {
          if (preparing !== request) return;
          preparing = null;
          if (ready && slideReady(index) && (manual || (!blockReason() && !focused))) go(index,manual,direction);
          else { remaining = ready ? interval : 1000; sync(); }
        });
        return;
      }
      preparing = null;
      stopAuto(false); remaining = interval;
      const steps = direction < 0 ? (active-index+count)%count : (index-active+count)%count;
      const skipBrokenFrames = unavailable.has(active) || (unavailable.size > 0 && steps > 1);
      let nextPhysical = index+1;
      if (active === count-1 && index === 0 && direction >= 0) nextPhysical = count+1;
      if (active === 0 && index === count-1 && direction <= 0) nextPhysical = 0;
      const outgoing = active;
      active = index;
      physical = nextPhysical;
      elapsed = 0; photoElapsed = photoClocks[index];
      presentationManual = manual;
      mark();
      const jump = manual && direction === 0 && steps > 1;
      const dissolve = jump || (mobilePhoto.matches && (!manual || direction === 0));
      beginMove(skipBrokenFrames,dissolve ? outgoing : null);
    };
    hero.addEventListener('home:intro-complete',() => { introPending = false; sync(); });
    setTimeout(() => { if (introPending) { introPending = false; sync(); } },2200);
    track.addEventListener('transitionend',event => { if (event.target === track && event.propertyName === 'transform') finish(); });

    const categorySlide = (category,after = active) => {
      for (let step = 1; step <= count; step++) {
        const index = (after+step)%count;
        if (categoryOf(index) === category && !unavailable.has(index)) return index;
      }
      return null;
    };
    controls.forEach((button,index) => {
      button.addEventListener('click',() => go(categorySlide(button.dataset.homeCategory),true));
      button.addEventListener('keydown',event => {
        const enabled = controls.map((control,i) => control.disabled ? -1 : i).filter(i => i >= 0);
        if (!enabled.length) return;
        const current = enabled.indexOf(index);
        let next = index;
        if (event.key === 'ArrowRight') next = enabled[(current+1)%enabled.length];
        else if (event.key === 'ArrowLeft') next = enabled[(current-1+enabled.length)%enabled.length];
        else if (event.key === 'Home') next = enabled[0];
        else if (event.key === 'End') next = enabled[enabled.length-1];
        else return;
        event.preventDefault(); event.stopPropagation();
        go(categorySlide(controls[next].dataset.homeCategory),true);
        controls[next].focus({preventScroll:true});
      });
    });
    hero.addEventListener('keydown',event => {
      if (!event.target.closest('[data-home-slide]')) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      go(nextAvailable(active,direction),true,direction);
      controlFor(active)?.focus({preventScroll:true});
    });
    nextButton.addEventListener('click',() => go(nextAvailable(active),true,1));
    document.addEventListener('keydown',event => { if (['Tab','ArrowLeft','ArrowRight','Home','End'].includes(event.key)) keyboardNavigation = true; },true);
    hero.addEventListener('focusin',() => { focused = keyboardNavigation; sync(); });
    hero.addEventListener('focusout',() => requestAnimationFrame(() => { focused = hero.contains(document.activeElement) && keyboardNavigation; sync(); }));
    document.addEventListener('pointerdown',() => { keyboardNavigation = false; if (focused) { focused = false; sync(); } },{passive:true,capture:true});

    /* A tap opens the photograph; a horizontal gesture slides the track. */
    viewport.addEventListener('pointerdown',event => {
      if (event.isPrimary === false && drag) { drag = null; track.classList.remove('is-dragging'); hero.classList.remove('is-hero-dragging'); position(); sync(); return; }
      if (event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return;
      if (moving || fadeLayer || preparing) interruptTransition();
      // A new contact is a real new gesture, not the synthetic click from the last swipe.
      suppressUntil = 0;
      drag = {id:event.pointerId,x:event.clientX,y:event.clientY,dx:0,started:performance.now(),locked:false};
      sync();
    });
    viewport.addEventListener('pointermove',event => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX-drag.x, dy = event.clientY-drag.y;
      if (!drag.locked) {
        if (Math.max(Math.abs(dx),Math.abs(dy)) < 9) return;
        if (Math.abs(dy) > Math.abs(dx)) { drag = null; sync(); return; }
        drag.locked = true;
        viewport.setPointerCapture(event.pointerId);
        track.classList.add('is-dragging');
        hero.classList.add('is-hero-dragging');
      }
      event.preventDefault();
      const width = viewport.clientWidth;
      drag.dx = Math.sign(dx)*Math.min(Math.abs(dx),width*.95);
      track.style.transform = `translate3d(calc(${-physical*100}% + ${drag.dx}px),0,0)`;
    });
    const endDrag = (event,cancelled = false) => {
      if (!drag || event.pointerId !== drag.id) return;
      const gesture = drag;
      drag = null;
      track.classList.remove('is-dragging');
      hero.classList.remove('is-hero-dragging');
      if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
      if (!gesture.locked) { sync(); return; }
      suppressUntil = performance.now()+550;
      const speed = Math.abs(gesture.dx)/Math.max(1,performance.now()-gesture.started);
      const advance = !cancelled && (Math.abs(gesture.dx)>viewport.clientWidth*.15 || (Math.abs(gesture.dx)>35 && speed>.45));
      if (advance) {
        const direction = gesture.dx < 0 ? 1 : -1;
        go(nextAvailable(active,direction),true,direction);
      } else beginMove();
    };
    viewport.addEventListener('pointerup',event => endDrag(event));
    viewport.addEventListener('pointercancel',event => endDrag(event,true));
    viewport.addEventListener('lostpointercapture',event => endDrag(event,true));
    window.addEventListener('pointerup',event => endDrag(event));
    window.addEventListener('pointercancel',event => endDrag(event,true));
    hero.addEventListener('click',event => {
      if (!viewport.contains(event.target)) return;
      if (performance.now()<suppressUntil) { event.preventDefault(); event.stopImmediatePropagation(); return; }
      // Keyboard and assistive activation may arrive without a pointerdown.
      if (moving || fadeLayer || preparing) interruptTransition();
    },true);
    const recover = () => {
      drag = null; pending = null; preparing = null; moving = false;
      clearFade();
      clearTimeout(fallback);
      physical = active+1;
      track.classList.remove('is-dragging','is-moving');
      hero.classList.remove('is-hero-dragging');
      position(true); present(presentationManual); warmNeighbours();
      const bounds = hero.getBoundingClientRect();
      visible = bounds.bottom > 0 && bounds.top < innerHeight;
      sync();
    };
    document.addEventListener('visibilitychange',() => { if (document.hidden) recover(); else { introPending = false; recover(); } });
    new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['class']});
    // Dialogs may be added after the carousel, and closing one must reliably resume it.
    new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes' || [...record.addedNodes,...record.removedNodes].some(node => node.nodeType === 1 && (node.matches('dialog') || node.querySelector('dialog'))))) sync();
    }).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
    window.addEventListener('pagehide',() => { stopAuto(); stopClock(); clearFade(); });
    window.addEventListener('pageshow',() => { introPending = false; recover(); });
    window.addEventListener('focus',() => { if (drag) recover(); else sync(); });
    reduce.addEventListener('change',() => { if (moving) finish(); sync(); });
    let measuredWidth = viewport.clientWidth;
    window.addEventListener('resize',() => {
      const width = viewport.clientWidth;
      if (Math.abs(width-measuredWidth) < 1) return;
      measuredWidth = width;
      clearTimeout(fallback); clearFade(); moving = false; pending = null; preparing = null; drag = null;
      physical = active+1;
      track.classList.remove('is-dragging','is-moving'); hero.classList.remove('is-hero-dragging');
      position(true); present(presentationManual); revealControl(); warmNeighbours(); sync();
    },{passive:true});
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(entries => { visible = entries[0].isIntersecting; sync(); },{threshold:.1}).observe(hero);
    }
    /* Recover one failed request per image without changing its viewer source. */
    const retried = new WeakSet();
    const markUnavailable = index => {
      unavailable.add(index);
      const button = controlFor(index);
      const missingCategory = slides.every((slide,i) => slide.dataset.category !== categoryOf(index) || unavailable.has(i));
      if (button && missingCategory) {
        button.disabled = true;
        button.setAttribute('aria-disabled','true');
        button.title = 'Foto’s momenteel niet beschikbaar';
      }
      if (active === index) {
        const next = nextAvailable(index);
        if (next !== null) {
          clearTimeout(fallback); clearFade(); moving = false; pending = null;
          track.classList.remove('is-moving');
          go(next,false,1);
        } else {
          status.textContent = 'De foto’s konden niet worden geladen.';
          sync();
        }
      } else sync();
    };
    function restoreImage(image) {
      const slide = image.closest('[data-home-slide],[data-home-clone]');
      if (!slide) return;
      const index = Number(slide.dataset.homeSlide ?? slide.dataset.homeClone);
      if (!unavailable.delete(index)) return;
      decoded.delete(image);
      const button = controlFor(index);
      if (button) { button.disabled = false; button.removeAttribute('aria-disabled'); button.removeAttribute('title'); }
      // A late load/decode after connectivity returns becomes selectable again.
      sync();
    }
    [...track.querySelectorAll('img'),...rail.querySelectorAll('img')].forEach(image => {
      const failed = () => {
        if (retried.has(image) && !image.complete) return;
        if (!retried.has(image)) {
          retried.add(image);
          const retry = new URL(sourceOf(image),document.baseURI);
          retry.searchParams.set('home_retry',String(Date.now()));
          // Retry the selected responsive candidate, not a small fallback hidden by srcset.
          image.removeAttribute('srcset');
          image.closest('picture')?.querySelectorAll('source').forEach(source => source.removeAttribute('srcset'));
          image.src = retry.href;
          return;
        }
        const slide = image.closest('[data-home-slide],[data-home-clone]');
        if (slide) markUnavailable(Number(slide.dataset.homeSlide ?? slide.dataset.homeClone));
        else image.style.opacity = '0';
      };
      image.addEventListener('load',() => restoreImage(image));
      image.addEventListener('error',failed);
      if (image.complete && image.naturalWidth === 0) setTimeout(() => {
        if (image.complete && image.naturalWidth === 0 && !retried.has(image)) failed();
      },0);
    });
    const copy = hero.querySelector('.showcase-copy');
    if (copy && 'ResizeObserver' in window) {
      new ResizeObserver(() => hero.style.setProperty('--showcase-copy-height', `${copy.offsetHeight}px`)).observe(copy);
    }
    mark(); present(false); position(true); sync();

    /* Published photos replaced the authored one: keep that photo in place until its successor is decoded. */
    if (authored && !authored.isConnected && canAnimate(viewport) && introPending) {
      const delay = `${Math.min(0,Math.round(introStarted-performance.now()))}ms`;
      const syncIntro = image => image.style.setProperty('animation-delay',delay,'important');
      photoElements[0].forEach(element => element.querySelectorAll('img').forEach(syncIntro));
      const shown = [...authored.querySelectorAll('.showcase-photo img')].some(image => image.complete && image.naturalWidth > 1);
      if (shown) {
        const layer = clone(authored,0);
        layer.removeAttribute('data-home-clone');
        layer.classList.remove('home-slide-clone');
        layer.classList.add('home-slide-leaving','is-authored-photo');
        layer.querySelectorAll('img').forEach(image => { image.loading = 'eager'; syncIntro(image); });
        viewport.append(layer);
        prepareSlide(0).then(() => {
          layer.animate([{opacity:1},{opacity:0}],{duration:900,easing,fill:'forwards'}).onfinish = () => layer.remove();
        });
      }
    }
  };
  // Wait for published photos before capturing slide and viewer elements.
  const startAfterCMS = () => {
    const ready = window.SDLCMSReady;
    if (ready && typeof ready.then === 'function') ready.then(start, start);
    else start();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startAfterCMS, { once: true });
  else startAfterCMS();
})();
