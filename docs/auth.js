(function () {
  "use strict";
  // Вход только через российские сервисы (юрисдикция РФ):
  // VK ID, Яндекс ID, Госуслуги (ЕСИА) + одноразовая ссылка на российскую почту.
  // Gmail и зарубежные провайдеры намеренно не поддерживаются.
  var $ = function (id) { return document.getElementById(id); };
  var modal = $("authModal");
  var headerAuth = $("headerAuth");
  var API = (window.SUBTITRY_API || "").replace(/\/$/, "");

  var RU_MAIL_DOMAINS = ["mail.ru", "bk.ru", "inbox.ru", "list.ru", "yandex.ru", "ya.ru", "narod.ru"];
  function isRuEmail(email) {
    var parts = String(email || "").trim().toLowerCase().split("@");
    if (parts.length !== 2 || !parts[0] || parts[0].length > 64) return false;
    return RU_MAIL_DOMAINS.indexOf(parts[1]) >= 0;
  }

  function currentUser() {
    try { return JSON.parse(localStorage.getItem("subtitry-user") || "null"); } catch (e) { return null; }
  }
  function saveUser(u) {
    try { localStorage.setItem("subtitry-user", JSON.stringify(u)); } catch (e) {}
    renderHeader();
  }
  function clearUser() {
    try { localStorage.removeItem("subtitry-user"); } catch (e) {}
    renderHeader();
  }
  function renderHeader() {
    var u = currentUser();
    if (!u) {
      headerAuth.innerHTML = '<button type="button" class="btn btn-ghost btn-sm" data-open-auth>Войти</button>';
    } else {
      var name = String(u.name || u.email || "Гость").replace(/[<>&"]/g, "");
      var initial = name.charAt(0).toUpperCase();
      headerAuth.innerHTML =
        '<span class="user-chip"><span class="avatar" aria-hidden="true">' + initial + "</span>" + name + "</span>" +
        '<button type="button" class="btn btn-ghost btn-sm" id="logoutBtn">Выйти</button>';
      var lo = $("logoutBtn");
      if (lo) lo.addEventListener("click", clearUser);
    }
    bindOpeners();
  }
  function bindOpeners() {
    headerAuth.querySelectorAll("[data-open-auth]").forEach(function (b) {
      b.addEventListener("click", openModal);
    });
  }
  function openModal() {
    modal.hidden = false;
    var f = modal.querySelector("button, input");
    if (f) f.focus();
  }
  function closeModal() { modal.hidden = true; }

  $("authClose").addEventListener("click", closeModal);
  modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !modal.hidden) closeModal(); });

  document.querySelectorAll(".provider").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var provider = btn.getAttribute("data-provider");
      var names = { vk: "VK ID", yandex: "Яндекс ID", gosuslugi: "Госуслуги" };
      if (API) {
        // Когда бэкенд задеплоен: редирект на OAuth-старт воркера.
        window.location.href = API + "/auth/" + provider + "?return=" + encodeURIComponent(window.location.href.split("#")[0]);
        return;
      }
      var msg = $("emailMsg");
      msg.className = "auth-msg";
      msg.textContent =
        "«" + (names[provider] || provider) + "» пока настраивается владельцем сайта: нужно зарегистрировать приложение в " +
        (provider === "gosuslugi" ? "ЕСИА (Госуслуги)" : names[provider]) +
        " и вписать его ключи в бэкенд. Инструкция — в README репозитория, раздел «Вход только через российские сервисы». Сейчас можно войти по российской почте ниже.";
    });
  });

  $("emailForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = $("emailInput").value.trim();
    var msg = $("emailMsg");
    if (!isRuEmail(email)) {
      msg.className = "auth-msg err";
      msg.textContent = "Поддерживается только российская почта: mail.ru, bk.ru, inbox.ru, list.ru, yandex.ru или ya.ru. Gmail и другие зарубежные домены здесь запрещены.";
      return;
    }
    msg.className = "auth-msg";
    msg.textContent = "Отправляем одноразовую ссылку на " + email + "…";
    var done = function () {
      msg.className = "auth-msg ok";
      msg.textContent = "Ссылка отправлена на " + email + ". Она действует 15 минут. (На чистом GitHub Pages без бэкенда письмо не уйдёт — нужен Worker из папки worker/, см. README.)";
    };
    if (API) {
      fetch(API + "/auth/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email })
      }).then(function (r) { return r.json(); }).then(done).catch(function () {
        msg.className = "auth-msg err";
        msg.textContent = "Не удалось отправить ссылку. Попробуйте ещё раз чуть позже.";
      });
    } else {
      // Демо-режим без бэкенда: запоминаем пользователя локально, чтобы показать UI.
      setTimeout(function () {
        saveUser({ email: email, name: email.split("@")[0], provider: "email" });
        done();
        closeModal();
      }, 600);
    }
  });

  renderHeader();
})();
