(function () {
  'use strict';

  var CREATE_TIME = Math.round(new Date('2022-01-22T00:00:00').getTime() / 1000);
  var footerVisible = true;
  var timerId = null;
  var lastWorkingState = null;

  function pad(n) {
    return n > 9 ? String(n) : '0' + n;
  }

  function ensureNodes(workboard) {
    var badge = workboard.querySelector('.boardsign');
    var runtime = workboard.querySelector('#runtime');
    if (!badge || !runtime) {
      workboard.innerHTML =
        "<span class='boardsign local-status-pill'><i class='fas fa-mug-hot' aria-hidden='true'></i> <span class='boardsign-text'>工作中</span></span>" +
        "<div id='runtime'></div>";
      badge = workboard.querySelector('.boardsign');
      runtime = workboard.querySelector('#runtime');
      lastWorkingState = null;
    }
    return { badge: badge, runtime: runtime };
  }

  function updateRuntime() {
    if (document.hidden || !footerVisible) return;
    var workboard = document.getElementById('workboard');
    if (!workboard) return;

    var now = Math.round(Date.now() / 1000);
    var sec = Math.max(0, now - CREATE_TIME);
    var years = Math.floor(sec / (365 * 24 * 3600));
    sec %= 365 * 24 * 3600;
    var days = Math.floor(sec / (24 * 3600));
    sec %= 24 * 3600;
    var hours = Math.floor(sec / 3600);
    sec %= 3600;
    var mins = Math.floor(sec / 60);
    sec %= 60;

    var nodes = ensureNodes(workboard);
    var isWorking = hours < 22 && hours > 7;
    if (lastWorkingState !== isWorking) {
      lastWorkingState = isWorking;
      var icon = nodes.badge.querySelector('i');
      var textNode = nodes.badge.querySelector('.boardsign-text');
      if (isWorking) {
        nodes.badge.className = 'boardsign local-status-pill is-working';
        nodes.badge.title = '距离百年老店也就差不到一百年~';
        if (icon) icon.className = 'fas fa-mug-hot';
        if (textNode) textNode.textContent = '工作中';
      } else {
        nodes.badge.className = 'boardsign local-status-pill is-sleeping';
        nodes.badge.title = '这个点了应该去睡觉啦，熬夜对身体不好哦';
        if (icon) icon.className = 'fas fa-moon';
        if (textNode) textNode.textContent = '睡眠中';
      }
    }
    nodes.runtime.textContent =
      years + ' YEAR ' + days + ' DAYS ' + pad(hours) + ' : ' + pad(mins) + ' : ' + pad(sec);
  }

  function startLoop() {
    if (timerId !== null) return;
    updateRuntime();
    timerId = window.setInterval(updateRuntime, 1000);
  }

  function stopLoop() {
    if (timerId === null) return;
    window.clearInterval(timerId);
    timerId = null;
  }

  function syncLoop() {
    if (document.hidden || !footerVisible) {
      stopLoop();
    } else {
      startLoop();
    }
  }

  function initObserver() {
    var footer = document.getElementById('footer') || document.getElementById('workboard');
    if (footer && 'IntersectionObserver' in window) {
      footerVisible = false;
      var io = new IntersectionObserver(function (entries) {
        footerVisible = entries.some(function (e) { return e.isIntersecting; });
        syncLoop();
      }, { rootMargin: '120px 0px' });
      io.observe(footer);
    } else {
      footerVisible = true;
      syncLoop();
    }
  }

  document.addEventListener('visibilitychange', syncLoop);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initObserver, { once: true });
  } else {
    initObserver();
  }
})();
