/* Local zero-Swiper history ticker (那年今日) — loads ~8 KB daily /lib/history/json/days/MMDD.json */
(function () {
  var container = document.getElementById("history-container");
  var wrapper = document.getElementById("history_container_wrapper");
  if (!container || !wrapper || wrapper.dataset.historyBound === "1") return;
  wrapper.dataset.historyBound = "1";

  var now = new Date();
  var mm = String(now.getMonth() + 1).padStart(2, "0");
  var dd = String(now.getDate()).padStart(2, "0");
  var mmdd = mm + dd;
  var key = "S" + mmdd;

  function fetchDaily() {
    return fetch("/lib/history/json/days/" + mmdd + ".json", { credentials: "same-origin" })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (list) {
        if (Array.isArray(list) && list.length) return list;
        return fetch("/lib/history/json/" + mm + ".json", { credentials: "same-origin" })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (data) { return (data && data[key]) || []; });
      });
  }

  fetchDaily()
    .then(function (list) {
      if (!list || !list.length) return;
      wrapper.innerHTML = list.map(function (item, idx) {
        return (
          '<div class="history_slide' + (idx === 0 ? " is-active" : "") + '">' +
          '<span class="history_slide_time">A.D.' + item.year + "</span>" +
          '<span class="history_slide_link">' + item.title + "</span>" +
          "</div>"
        );
      }).join("");

      var slides = wrapper.querySelectorAll(".history_slide");
      if (slides.length <= 1) return;
      var current = 0;
      var timer = null;

      function advance() {
        slides[current].classList.remove("is-active");
        current = (current + 1) % slides.length;
        slides[current].classList.add("is-active");
      }
      function start() {
        if (!timer) timer = setInterval(advance, 5000);
      }
      function stop() {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
      }
      container.addEventListener("mouseenter", stop);
      container.addEventListener("mouseleave", start);
      start();
    })
    .catch(function () {});
})();
