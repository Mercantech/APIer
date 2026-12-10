"""Exercise the DMR FTP data channel and final reply independently, without a network."""
from contextlib import nullcontext
import ftplib
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch


spec = importlib.util.spec_from_file_location("dmr_sync", Path(__file__).with_name("dmr-sync.py"))
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
NAME = "ESStatistikListeModtag-20260104-100000.zip"
CONTENT = b"synthetic archive bytes"


class DownloadTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.target = self.directory / NAME
        self.partial = self.target.with_suffix(".zip.partial")
        self.budget = Mock()
        self.ftp = Mock(spec=ftplib.FTP)
        self.data = Mock()
        self.ftp.transfercmd.return_value = nullcontext(self.data)
        ftp_source = patch.object(sync, "source", return_value=nullcontext(self.ftp))
        ftp_source.start()
        self.addCleanup(ftp_source.stop)

    def download(self):
        return sync.fetch_archive(NAME, len(CONTENT), self.directory, self.budget)

    def test_exact_size_and_lost_final_reply_reaches_import_in_once_mode(self):
        self.data.recv.side_effect = [CONTENT, b""]
        self.ftp.voidresp.side_effect = TimeoutError("no final response")
        argv = ["dmr-sync.py", "--once", "--mode", "full", "--directory", str(self.directory)]
        with patch.object(sys, "argv", argv), patch.object(sync.signal, "signal"), \
                patch.object(sync, "latest", return_value=(NAME, len(CONTENT))), \
                patch.object(sync, "StorageBudget", return_value=self.budget), \
                patch.object(sync, "run_import") as run_import, self.assertLogs(level="WARNING"):
            sync.main()
        run_import.assert_called_once_with(self.target, self.budget)
        self.assertEqual(self.target.read_bytes(), CONTENT)
        self.assertFalse(self.partial.exists())

    def test_short_transfer_keeps_partial_and_resumes_at_received_offset(self):
        prefix = CONTENT[:7]
        self.data.recv.side_effect = [prefix, b""]
        self.ftp.voidresp.side_effect = TimeoutError("no final response")
        with self.assertRaises(TimeoutError):
            self.download()
        self.assertEqual(self.partial.read_bytes(), prefix)
        self.assertFalse(self.target.exists())
        self.ftp.voidresp.side_effect = None
        self.data.recv.side_effect = [CONTENT[len(prefix):], b""]
        self.assertEqual(self.download().read_bytes(), CONTENT)
        self.ftp.transfercmd.assert_called_with("RETR " + NAME, rest=len(prefix))

    def test_normal_complete_transfer(self):
        self.data.recv.side_effect = [CONTENT[:5], CONTENT[5:], b""]
        self.assertEqual(self.download().read_bytes(), CONTENT)
        self.ftp.voidcmd.assert_called_once_with("TYPE I")
        self.ftp.transfercmd.assert_called_once_with("RETR " + NAME, rest=None)
        self.ftp.voidresp.assert_called_once_with()

    def test_data_timeout_after_exact_size_is_not_a_final_reply_timeout(self):
        self.data.recv.side_effect = [CONTENT, TimeoutError("data channel")]
        with self.assertRaises(TimeoutError):
            self.download()
        self.ftp.voidresp.assert_not_called()
        self.assertFalse(self.target.exists())

    def test_negative_final_reply_propagates_even_with_all_bytes(self):
        self.data.recv.side_effect = [CONTENT, b""]
        self.ftp.voidresp.side_effect = ftplib.error_temp("426 transfer aborted")
        with self.assertRaises(ftplib.error_temp):
            self.download()
        self.assertFalse(self.target.exists())


if __name__ == "__main__":
    unittest.main()

