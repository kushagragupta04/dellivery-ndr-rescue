import { createRoot } from 'react-dom/client';
import { Chat } from './Chat.jsx';
import { Console } from './Console.jsx';
import { Home } from './Home.jsx';
import './styles.css';

const { pathname } = window.location;
const page = pathname.startsWith('/chat/') ? <Chat id={pathname.split('/')[2]} />
  : pathname === '/console' ? <Console /> : <Home />;
createRoot(document.getElementById('root')).render(page);
