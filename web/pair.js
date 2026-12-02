'use strict';
function updateMotion(){document.documentElement.classList.toggle('background-paused',document.hidden);}
document.addEventListener('visibilitychange',updateMotion);
updateMotion();
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  const token = document.querySelector('#pair');
  try {
    const response = await fetch('/api/pair', {method: 'POST', headers: {'Content-Type': 'application/json','X-Canvas-Helper':'1'}, body: JSON.stringify({token: token.value.trim()})});
    if (!response.ok) throw Error((await response.json()).error);
    token.value = '';
    location.reload();
  } catch (error) { document.querySelector('[role=status]').textContent = error.message; }
});
