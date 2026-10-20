// Reuse the tour's localized instructions so the guide stays in sync.
document.documentElement.lang = chrome.i18n.getUILanguage();
const guide = document.getElementById('tutorial');
for (const step of DrawtionTour.STEPS) {
  const section = document.createElement('section');
  section.id = step.id;
  const title = document.createElement('h2');
  title.textContent = step.title;
  const text = document.createElement('p');
  text.textContent = step.body;
  section.append(title, text);
  guide.appendChild(section);
}
