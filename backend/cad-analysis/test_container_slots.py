from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from uuid import uuid4

from container_slots import ContainerSlots


class ContainerSlotsTest(unittest.TestCase):
    def test_another_analysis_process_cannot_take_a_third_slot(self):
        with TemporaryDirectory() as directory:
            slots = ContainerSlots(Path(directory))
            recovery = lambda *_: False
            with slots.acquire(0, recovery), slots.acquire(0, recovery):
                child = subprocess.run(
                    [sys.executable, "-B", "-c", "from pathlib import Path; import sys; "
                     "from container_slots import ContainerSlots; "
                     "assert ContainerSlots(Path(sys.argv[1])).acquire(0, lambda *_: False) is None", directory],
                    capture_output=True, timeout=10,
                )
                self.assertEqual(child.returncode, 0, child.stderr.decode())
            with slots.acquire(0, recovery):
                with slots.acquire(0, recovery) as other:
                    self.assertIsNotNone(other)

    def test_pending_create_survives_lock_release_until_recovery_confirms_cleanup(self):
        with TemporaryDirectory() as directory:
            slots = ContainerSlots(Path(directory), count=1)
            name = f"cad-recognition-{uuid4().hex}"
            with slots.acquire(0, lambda *_: False) as lease:
                lease.reserve(name)

            recovered = []

            def cleanup(name, confirmed, _remaining):
                recovered.append((name, confirmed))
                return len(recovered) == 2

            self.assertIsNone(slots.acquire(0, cleanup))
            with slots.acquire(0, cleanup):
                self.assertEqual(recovered, [(name, False), (name, False)])

    def test_abrupt_analysis_exit_keeps_its_container_identity_for_recovery(self):
        with TemporaryDirectory() as directory:
            name = f"cad-recognition-{uuid4().hex}"
            child = subprocess.run(
                [sys.executable, "-B", "-c", "from pathlib import Path; import sys, os; "
                 "from container_slots import ContainerSlots; "
                 "with_slot = ContainerSlots(Path(sys.argv[1]), count=1).acquire(0, lambda *_: False); "
                 "with_slot.reserve(sys.argv[2], confirmed=True); os._exit(7)", directory, name],
                capture_output=True, timeout=10,
            )
            self.assertEqual(child.returncode, 7, child.stderr.decode())
            slots = ContainerSlots(Path(directory), count=1)
            recovered = []

            def cleanup(container, confirmed, _remaining):
                recovered.append((container, confirmed))
                return True

            with slots.acquire(0, cleanup) as lease:
                self.assertEqual(recovered, [(name, True)])
                self.assertIsNone(lease.read())
