import { useEffect, useRef, useState } from 'react';

export function useConversationScroll(primary, fallback, revision, enabled = true) {
  const following = useRef(true);
  const [showLatest, setShowLatest] = useState(false);

  function onScroll(event) {
    const element = event.currentTarget;
    following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 64;
    setShowLatest(!following.current);
  }

  function jumpToLatest() {
    const element = primary.current ?? fallback?.current;
    following.current = true;
    setShowLatest(false);
    if (element) element.scrollTop = element.scrollHeight;
  }

  useEffect(() => {
    const element = primary.current ?? fallback?.current;
    if (enabled && element && following.current) element.scrollTop = element.scrollHeight;
  }, [primary, fallback, revision, enabled]);

  return { onScroll, showLatest, jumpToLatest };
}
