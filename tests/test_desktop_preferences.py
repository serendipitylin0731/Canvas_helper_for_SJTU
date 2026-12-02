from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from desktop.preferences import Preferences
from desktop.windows_store import Credentials
from web.server import App


class DesktopPreferencesTests(unittest.TestCase):
    def test_defaults_and_persistent_choices(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(Preferences, "startup_entry", return_value=""):
            prefs = Preferences(folder)
            self.assertEqual(prefs.values(), {"autoStart":False, "rememberLogin":True, "closeBehavior":"ask"})
            prefs.change("rememberLogin", False)
            prefs.change("closeBehavior", "tray")
            self.assertEqual(Preferences(folder).values(), {"autoStart":False, "rememberLogin":False, "closeBehavior":"tray"})
            with self.assertRaises(ValueError):
                prefs.change("closeBehavior", "invalid")
            self.assertEqual(Preferences(folder).closing, "tray")

    def test_disabling_persistence_retains_only_the_active_school_session(self):
        with tempfile.TemporaryDirectory() as folder, patch("desktop.windows_store.transform", side_effect=lambda v,_:v):
            store = Credentials(folder)
            store.write("academic", "sample")
            store.write("ai", "other setting")
            store.remember_school(False)
            self.assertEqual(store.read("academic"), "sample")
            store.write("academic", "current")
            self.assertFalse(store.path("academic").exists())
            self.assertEqual(Credentials(folder).read("academic"), "")
            self.assertEqual(store.read("ai"), "other setting")
            store.remember_school(True)
            self.assertEqual(Credentials(folder).read("academic"), "current")
            store.remember_school(False, current=False)
            self.assertEqual(store.read("academic"), "")

    def test_background_desktop_window_keeps_its_device_session(self):
        with tempfile.TemporaryDirectory() as folder, App(("127.0.0.1",0), Path(folder), {}) as app:
            session, key = app.session("")
            session.desktop_launched = True
            session.last_used -= 13 * 3600
            self.assertIs(app.session(key)[0], session)
