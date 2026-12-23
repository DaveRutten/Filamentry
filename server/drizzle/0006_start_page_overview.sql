-- The overview is the new default start page. Rows still on the old default move along; a user who picked a page in Profile > Appearance can pick it again.
UPDATE `user_prefs` SET `start_page` = 'overview' WHERE `start_page` = 'inventory';
