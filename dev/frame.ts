import { installFetch } from './mock-api';

installFetch(window);

await new Promise<void>((resolve, reject) => {
  const script = document.createElement('script');
  script.src = '/raw-bundle.js';
  script.onload = () => resolve();
  script.onerror = () => reject(new Error('bundle load failed'));
  document.head.appendChild(script);
});

console.log('[frame] bundle executed in iframe');
