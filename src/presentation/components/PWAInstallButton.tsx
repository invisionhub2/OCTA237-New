import { Download, Share } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Modal } from '../design-system/primitives.tsx';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

function detectIosSafari(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const ua = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isWebKit = /WebKit/.test(ua);
  return isIos && isWebKit && !/CriOS|FxiOS/.test(ua);
}

export function PWAInstallButton() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(detectStandalone);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  const isIosSafari = detectIosSafari();

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  if (isInstalled) {
    return null;
  }

  if (!deferredPrompt && !isIosSafari) {
    return null;
  }

  const handleClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      setDeferredPrompt(null);
      return;
    }
    if (isIosSafari) {
      setIosGuideOpen(true);
    }
  };

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => void handleClick()}>
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        Install App
      </Button>

      <Modal
        open={iosGuideOpen}
        onClose={() => setIosGuideOpen(false)}
        title="Install JAMB Intel on iOS"
        description="Save the platform to your home screen for offline UTME practice."
      >
        <ol className="list-decimal space-y-2.5 pl-5 text-sm text-ink-secondary">
          <li>
            Tap the <Share className="inline h-3.5 w-3.5 text-ink" aria-hidden="true" /> Share
            button in Safari&apos;s toolbar.
          </li>
          <li>Scroll down and tap Add to Home Screen.</li>
          <li>Confirm the name JAMB Intel and tap Add.</li>
        </ol>
      </Modal>
    </>
  );
}
