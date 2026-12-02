function actualizarVisibilidad(button, visible) {
  const input = document.getElementById(button.getAttribute('aria-controls'));
  if (!input || !['password', 'text'].includes(input.type)) return;
  input.type = visible ? 'text' : 'password';
  button.textContent = visible ? 'Ocultar' : 'Mostrar';
  const verbo = visible ? 'Ocultar' : 'Mostrar';
  button.setAttribute('aria-label', verbo + ' ' + button.dataset.passwordToggle);
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-password-toggle]');
  if (!button) return;
  const input = document.getElementById(button.getAttribute('aria-controls'));
  if (input) actualizarVisibilidad(button, input.type === 'password');
});

document.addEventListener('reset', (event) => {
  for (const button of event.target.querySelectorAll('[data-password-toggle]')) actualizarVisibilidad(button, false);
});
