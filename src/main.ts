import './styles/main.css';
import { App } from './App';
import { loadChineseFont } from './ui/fonts';

loadChineseFont();

const app = new App();
app.init(document.getElementById('app')!);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    app.dispose();
    document.querySelectorAll('.hud, .director, .overlay, canvas.instruments').forEach((n) => n.remove());
  });
}
