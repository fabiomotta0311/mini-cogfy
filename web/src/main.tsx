// Entrada do painel: React Router (as telas) + TanStack Query (busca de dados), como no Cogfy.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { Layout } from './Layout';
import { ChatPage } from './pages/Chat';
import { AssistantsPage } from './pages/Assistants';
import { InboxPage } from './pages/Inbox';
import { UsagePage } from './pages/Usage';
import { TablesPage } from './pages/Tables';
import { ConnectionsPage } from './pages/Connections';
import { SecurityPage } from './pages/Security';

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <ChatPage /> },
      { path: '/assistentes', element: <AssistantsPage /> },
      { path: '/atendimento', element: <InboxPage /> },
      { path: '/custos', element: <UsagePage /> },
      { path: '/tabelas', element: <TablesPage /> },
      { path: '/conexoes', element: <ConnectionsPage /> },
      { path: '/seguranca', element: <SecurityPage /> },
    ],
  },
]);

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
