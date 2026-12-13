(function () {
  'use strict';

  // Envia o formulário quando um seletor muda.
  document.querySelectorAll('[data-autosubmit]').forEach(function (campo) {
    campo.addEventListener('change', function () {
      if (campo.form) campo.form.submit();
    });
  });

  // Botão Atualizar.
  var atualizar = document.getElementById('btn-atualizar');
  if (atualizar) {
    atualizar.addEventListener('click', function () {
      atualizar.classList.add('girando');
      window.location.reload();
    });
  }

  // Busca de candidatos.
  var btnBusca = document.getElementById('btn-busca');
  var areaBusca = document.getElementById('area-busca');
  var campoBusca = document.getElementById('campo-busca');
  if (btnBusca && areaBusca && campoBusca) {
    btnBusca.addEventListener('click', function () {
      var aberta = areaBusca.classList.toggle('aberta');
      btnBusca.setAttribute('aria-expanded', aberta ? 'true' : 'false');
      if (aberta) campoBusca.focus();
    });
    campoBusca.addEventListener('input', function () {
      var termo = campoBusca.value.trim().toLowerCase();
      document.querySelectorAll('.candidato').forEach(function (card) {
        var nome = (card.getAttribute('data-nome') || '').toLowerCase();
        card.style.display = nome.indexOf(termo) !== -1 ? '' : 'none';
      });
    });
  }

  // Diálogo de informações.
  var btnInfo = document.getElementById('btn-info');
  var dlgInfo = document.getElementById('dlg-info');
  if (btnInfo && dlgInfo) {
    btnInfo.addEventListener('click', function () {
      if (typeof dlgInfo.showModal === 'function') dlgInfo.showModal();
    });
    dlgInfo.querySelectorAll('[data-fechar]').forEach(function (b) {
      b.addEventListener('click', function () { dlgInfo.close(); });
    });
  }
})();
