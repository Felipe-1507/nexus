import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installBridge } from './bridge';
import { MobileApp } from './MobileApp';
import { uploadAttachment } from './upload';
import { setAttachmentSaver } from '@renderer/features/chat/save-attachment';
import { colorSystemBars, followKeyboard } from './viewport';
import 'virtual:nexus-theme.css';
import '../styles.css';
import './mobile.css';

installBridge();
setAttachmentSaver(uploadAttachment);
followKeyboard();
colorSystemBars();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MobileApp />
  </StrictMode>,
);
