"""Public NIST AP242 vectors paired with their native XDE tolerance types."""

import unittest
from pathlib import Path

import numpy as np
from cadquery import Shape
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDocStd import TDocStd_Document
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_GeomTolerance

from step_pmi import annotation_object, enum, label_id, labels
from step_pmi_frame import TYPE_CONTEXT, find_frame, load_symbols, match_symbol


class NistPmiGlyphTests(unittest.TestCase):
    def test_known_presentation_cells_match_native_types(self):
        sample = Path(__file__).resolve().parents[2] / 'piston_rod_samples' / 'NIST-PMI-5-STP' / 'nist_stc_06_asme1_ap242-e3.stp'
        if not sample.is_file():
            self.skipTest('NIST STC AP242 e3 fixture unavailable')
        reader = STEPCAFControl_Reader()
        reader.SetGDTMode(True)
        reader.ReadFile(str(sample))
        document = TDocStd_Document(TCollection_ExtendedString('BinXCAF'))
        self.assertTrue(reader.Transfer(document))
        tool = XCAFDoc_DocumentTool.DimTolTool_s(document.Main())
        xde_labels = {label_id(label): label for label in labels(tool.GetGeomToleranceLabels)}
        library = load_symbols()
        controls = {
            '0:1:4:40': 'GDT_FLATNESS', '0:1:4:41': 'GDT_FLATNESS',
            '0:1:4:28': 'GDT_POSITION', '0:1:4:32': 'GDT_POSITION',
            '0:1:4:36': 'GDT_SURFACE_PROFILE', '0:1:4:48': 'GDT_SURFACE_PROFILE',
        }
        for label_key, expected in controls.items():
            with self.subTest(label=label_key):
                obj = annotation_object(xde_labels[label_key], XCAFDoc_GeomTolerance)
                axes = obj.GetPlane()
                basis = np.array([axes.XDirection().Coord(), axes.YDirection().Coord()])
                origin = np.array(axes.Location().Coord())
                edges = Shape.cast(obj.GetPresentation()).Edges()
                paths = [(np.array([edge.startPoint().toTuple(), edge.endPoint().toTuple()]) - origin) @ basis.T
                         for edge in edges]
                frame = find_frame(paths, [str(index) for index in range(len(paths))])
                self.assertIsNotNone(frame)
                symbol = match_symbol(frame['rows'][0][0], TYPE_CONTEXT, library)
                self.assertIsNotNone(symbol)
                self.assertEqual(symbol['symbolId'], expected)
                self.assertIn(enum(obj.GetType()), symbol['types'])
