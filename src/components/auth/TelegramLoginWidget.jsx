import React, { useEffect, useRef } from 'react';

// Renders the Telegram Login Widget in redirect mode (data-auth-url): after login,
// Telegram sends the browser to authUrl with the signed user fields in the query.
// The callback mode (data-onauth) is not used because telegram-widget.js evaluates it
// with eval(), which the site's Content-Security-Policy blocks.

export default function TelegramLoginWidget({ 
  botName, 
  buttonSize = 'large', 
  cornerRadius = 12, 
  requestAccess = 'write', 
  authUrl,
  lang = 'en' 
}) {
  const containerRef = useRef(null);

  useEffect(() => {
    // 1. Create the script element
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.setAttribute('data-telegram-login', botName);
    script.setAttribute('data-size', buttonSize);
    script.setAttribute('data-radius', cornerRadius);
    script.setAttribute('data-request-access', requestAccess);
    script.setAttribute('data-userpic', 'false');
    script.setAttribute('data-lang', lang);
    script.setAttribute('data-auth-url', authUrl);
    script.async = true;

    // 2. Append to container
    if (containerRef.current) {
      containerRef.current.innerHTML = ''; // Clear any existing script
      containerRef.current.appendChild(script);
    }

    // Cleanup ONLY if component unmounts
    return () => {
      if (containerRef.current) {
        containerRef.current.innerHTML = '';
      }
    };
  }, [botName, buttonSize, cornerRadius, requestAccess, authUrl, lang]);

  return (
    <div 
      ref={containerRef} 
      style={{ 
        display: 'flex', 
        justifyContent: 'center', 
        alignItems: 'center', 
        minHeight: '40px',
        width: '100%',
        marginTop: '8px'
      }} 
    />
  );
}
