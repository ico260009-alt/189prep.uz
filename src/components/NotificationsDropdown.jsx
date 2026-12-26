import React, { useState, useEffect, useRef } from 'react';
import { Bell } from 'lucide-react';
import { supabase } from '../lib/supabase';

export default function NotificationsDropdown({ user, lang }) {
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const dropdownRef = useRef(null);

  const fetchNotifications = async () => {
    if (!user) return;
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(10);
        
      if (error) {
        console.error('Error fetching notifications:', error);
        setNotifications([]);
        setUnreadCount(0);
      } else if (data) {
        setNotifications(data);
        setUnreadCount(data.filter(n => !n.is_read).length);
      }
    } catch (err) {
      console.error('Unexpected error in notifications:', err);
      setNotifications([]);
      setUnreadCount(0);
    }
  };

  useEffect(() => {
    fetchNotifications();
  }, [user]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKey = (event) => { if (event.key === 'Escape') setIsOpen(false); };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  const markAsRead = async () => {
    const unreadIds = notifications.filter(n => !n.is_read).map(n => n.id);
    if (unreadIds.length > 0) {
      setUnreadCount(0);
      setNotifications(notifications.map(n => ({...n, is_read: true})));
      try {
        await supabase.from('notifications').update({ is_read: true }).in('id', unreadIds);
      } catch (e) {
        console.error('Error marking notifications as read:', e);
      }
    }
  };

  const toggleDropdown = async () => {
    if (!isOpen) {
      await fetchNotifications();
    }
    setIsOpen(!isOpen);
  };

  const ru = lang === 'ru';
  return (
    <div className="notif" ref={dropdownRef}>
      <button
        type="button"
        onClick={toggleDropdown}
        className="btn btn--icon btn--lg notif__btn"
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={unreadCount > 0 ? `${ru ? 'Уведомления, непрочитанных' : 'Bildirishnomalar, o‘qilmagan'}: ${unreadCount}` : (ru ? 'Уведомления' : 'Bildirishnomalar')}
      >
        <Bell size={20} aria-hidden="true" />
        {unreadCount > 0 && <span className="notif__count fig" aria-hidden="true">{unreadCount}</span>}
      </button>

      {isOpen && (
        <div className="notif__menu" role="region" aria-label={ru ? 'Уведомления' : 'Bildirishnomalar'}>
          <div className="notif__head">
            <h3 className="t-strong">{ru ? 'Уведомления' : 'Bildirishnomalar'}</h3>
            {unreadCount > 0 && (
              <button type="button" className="link t-small" onClick={markAsRead}>{ru ? 'Отметить прочитанными' : 'Hammasini o‘qildi deb belgilash'}</button>
            )}
          </div>
          <div className="notif__list">
            {notifications.length === 0 ? (
              <p className="notif__empty t-small t-muted">{ru ? 'Уведомлений пока нет.' : 'Hozircha bildirishnoma yo‘q.'}</p>
            ) : (
              notifications.map(n => (
                <div key={n.id} className="notif__item" data-unread={!n.is_read}>
                  <p className="t-small t-strong">{n.title}</p>
                  <p className="t-small t-muted">{n.message}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
