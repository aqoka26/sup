// Формы сайта: обращение в поддержку и удаление аккаунта. Без сторонних библиотек и трекеров.
(function () {
  'use strict';
  var meta = document.querySelector('meta[name="volt-api"]');
  var API = meta ? meta.getAttribute('content') : '';

  function show(el, text, ok) {
    el.textContent = text;
    el.className = 'status ' + (ok ? 'ok' : 'err');
    el.hidden = false;
  }

  function post(path, body, token) {
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(API + path, { method: 'POST', headers: headers, body: JSON.stringify(body) }).then(
      function (res) {
        return res.text().then(function (t) {
          var data = null;
          try {
            data = t ? JSON.parse(t) : null;
          } catch {
            data = null;
          }
          if (!res.ok) {
            var msg =
              data && data.error && data.error.message
                ? data.error.message
                : 'Ошибка ' + res.status;
            if (res.status === 429) msg = 'Слишком много попыток. Попробуй позже.';
            throw new Error(msg);
          }
          return data;
        });
      },
    );
  }

  function value(form, name) {
    var el = form.elements.namedItem(name);
    return el && 'value' in el ? String(el.value).trim() : '';
  }

  // ── Обращение в поддержку (и запрос удаления без входа) ──────────────────
  document.querySelectorAll('form[data-support]').forEach(function (form) {
    var status = form.querySelector('.status');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      post('/public/support', {
        kind: value(form, 'kind') || form.getAttribute('data-support'),
        message: value(form, 'message'),
        contactEmail: value(form, 'contactEmail') || null,
        website: value(form, 'website') || undefined,
      })
        .then(function () {
          form.reset();
          show(status, 'Обращение отправлено. Ответим на указанный email.', true);
        })
        .catch(function (err) {
          show(status, err.message, false);
        })
        .then(function () {
          btn.disabled = false;
        });
    });
  });

  // ── Удаление аккаунта со входом: сразу и полностью ───────────────────────
  var del = document.querySelector('form[data-delete]');
  if (del) {
    var delStatus = del.querySelector('.status');
    var step2 = del.querySelector('[data-step="confirm"]');
    var step1 = del.querySelector('[data-step="login"]');
    var token = null;
    del.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = e.submitter || del.querySelector('button[type=submit]:not([hidden])');
      if (btn) btn.disabled = true;
      var done = function () {
        if (btn) btn.disabled = false;
      };
      if (!token) {
        post('/auth/email/login', {
          email: value(del, 'email'),
          password: value(del, 'password'),
          platform: 'web',
          deviceName: 'Сайт: удаление аккаунта',
        })
          .then(function (t) {
            token = t.accessToken;
            step1.hidden = true;
            step2.hidden = false;
            delStatus.hidden = true;
          })
          .catch(function (err) {
            show(delStatus, err.message, false);
          })
          .then(done);
        return;
      }
      if (value(del, 'confirm') !== 'DELETE') {
        show(delStatus, 'Введи слово DELETE заглавными буквами.', false);
        done();
        return;
      }
      post('/account/delete', { confirm: 'DELETE' }, token)
        .then(function (r) {
          token = null;
          step2.hidden = true;
          show(
            delStatus,
            'Аккаунт и все данные на сервере удалены' +
              (r && r.filesDeleted ? ' (файлов: ' + r.filesDeleted + ')' : '') +
              '. Данные на телефоне удалятся вместе с приложением.',
            true,
          );
        })
        .catch(function (err) {
          show(delStatus, err.message, false);
        })
        .then(done);
    });
  }
})();
