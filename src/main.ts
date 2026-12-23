import './styles/main.css';
import { LowVoiceApp } from './ui/app';

const appEl = document.querySelector<HTMLElement>('#app');
if (!appEl) {
  throw new Error('#app element not found');
}

new LowVoiceApp(appEl);
