import unittest
from unittest.mock import patch

import numpy as np
from step_pmi_glyphs import datum_box, surface_texture_geometry

from step_pmi_frame import TYPE_CONTEXT, VALUE_CONTEXT, find_frame, fuse_frame, load_symbols, match_symbol, parse_cell, read_frame


def glyph_cell(name, *paths):
    return {'cellId': name, 'bounds': [0, 0, 1, 1],
            'sourceStrokeIds': [f'{name}-{i}' for i in range(len(paths))], 'paths': paths}


class PmiFrameTest(unittest.TestCase):
    def test_value_symbols_leave_numeric_strokes_available_to_ocr(self):
        angles = np.linspace(0, 2 * np.pi, 33)
        ring = np.column_stack((.80 + .12 * np.cos(angles), .50 + .12 * np.sin(angles)))
        kind = glyph_cell('type', [[.15, .5], [.85, .5]])
        value = glyph_cell('value', [[.08, .29], [.08, .70]], [[.08, .70], [.26, .68], [.28, .61], [.25, .52], [.08, .51]],
                           [[.13, .51], [.27, .29]], [[.34, .28], [.34, .70]], [[.47, .28], [.47, .70]],
                           ring, [[.74, .55], [.74, .44], [.80, .52], [.86, .44], [.86, .55]])
        def crop(cell, excluded, height):
            self.assertEqual(set(cell['sourceStrokeIds']) - set(excluded), {'value-3', 'value-4'})
            return object(), {}

        with patch('step_pmi_frame.render_cell', side_effect=crop):
            frame = read_frame({'rows': [[kind, value]], 'issues': []}, load_symbols(),
                               lambda _: [{'rec_text': '1.1', 'rec_score': .99}])
        candidate = fuse_frame(frame, 'straightness')
        self.assertEqual(candidate['normalizedValue']['value'], 1.1)
        self.assertEqual(candidate['normalizedValue']['zoneShape'], 'radius')
        self.assertEqual(candidate['fieldEvidence']['modifiers'], ['value', 'value-5', 'value-6'])

    def test_numeric_ocr_disambiguates_two_cell_frames_with_a_split_seven(self):
        kind = glyph_cell('type', [[.15, .50], [.85, .50]])
        value = glyph_cell('value', [[.15, .75], [.70, .75]], [[.70, .75], [.35, .15]])
        for row in ([kind, value], [value, kind]):
            with self.subTest(first=row[0]['cellId']), patch('step_pmi_frame.render_cell',
                    side_effect=lambda cell, *_: (cell['cellId'], {})):
                layout = read_frame({'rows': [row], 'issues': []}, load_symbols(), lambda cell_id: [
                    {'rec_text': '7' if cell_id == 'value' else '-', 'rec_score': .99}])
                self.assertEqual(fuse_frame(layout, 'straightness')['normalizedValue'],
                                 {'toleranceType': 'Straightness', 'value': 7.0})

    def test_split_modifier_letter_does_not_hide_the_numeric_stroke(self):
        angles = np.linspace(0, 2 * np.pi, 33)
        ring = np.column_stack((.75 + .18 * np.cos(angles), .5 + .18 * np.sin(angles)))
        letter = [[.70, .60], [.70, .42], [.81, .42]]
        for paths in ([letter], [letter[:2], letter[1:]]):
            cell = glyph_cell('value', [[.25, .28], [.25, .70]], ring, *paths)
            symbol = match_symbol(cell, VALUE_CONTEXT, load_symbols())
            self.assertIsNotNone(symbol)
            self.assertEqual(symbol['symbolId'], 'MATERIAL_MODIFIER')
            self.assertNotIn('value-0', symbol['sourceStrokeIds'])

    def test_total_runout_preserves_point_order_invariance(self):
        paths = [[(.38, .15), (.52, .85)], [(.52, .85), (.45, .68)], [(.52, .85), (.59, .68)],
                 [(.68, .15), (.82, .85)], [(.82, .85), (.75, .68)], [(.82, .85), (.89, .68)]]
        library = load_symbols()
        for candidate in (paths, [path[::-1] for path in paths]):
            self.assertEqual(match_symbol(glyph_cell('type', *candidate), TYPE_CONTEXT, library)['symbolId'],
                             'GDT_TOTAL_RUNOUT')

    def test_line_profile_accepts_a_semicircle_and_rejects_a_chevron(self):
        angles = np.linspace(0, np.pi, 25)
        arc = np.column_stack((.5 + .35 * np.cos(angles), .3 + .35 * np.sin(angles)))
        library = load_symbols()
        self.assertEqual(match_symbol(glyph_cell('type', arc), TYPE_CONTEXT, library)['symbolId'], 'GDT_LINE_PROFILE')
        chevron = [[.15, .55], [.50, .40], [.85, .55]]
        self.assertIsNone(match_symbol(glyph_cell('type', chevron), TYPE_CONTEXT, library))

    def test_new_tolerance_categories_can_flag_source_symbol_conflicts(self):
        layout = {'rows': [[{'cellId': 'type', 'role': 'type', 'symbol': {'types': ['Straightness']}}]]}
        self.assertIn('SOURCE_SYMBOL_CONFLICT', fuse_frame(layout, 'angularity')['issues'])

    def test_rotated_frame_retains_stroke_ids_and_excludes_leader(self):
        segments = [[(0, 0), (18, 0)], [(0, 5), (18, 5)],
                    *[[(x, 0), (x, 5)] for x in (0, 5, 12, 18)],
                    [(18, 2.5), (41, 2.5)]]
        angle = np.radians(29)
        axes = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]])
        paths = [np.asarray(line) @ axes.T + [100, -40] for line in segments]
        frame = find_frame(paths, [f'#{n}' for n in range(len(paths))])
        self.assertEqual(len(frame['rows']), 1)
        self.assertEqual(len(frame['rows'][0]), 3)
        self.assertEqual(frame['outsideStrokeIds'], ['#6'])
        self.assertNotIn('#6', frame['boundaryStrokeIds'])

    def test_small_decimal_and_common_datum_keep_their_evidence(self):
        self.assertEqual(parse_cell('0,05', 'value'), {'value': 0.05})
        self.assertEqual(parse_cell('0，03', 'value'), {'value': 0.03})
        self.assertEqual(parse_cell('０．０３', 'value'), {'value': 0.03})
        self.assertIsNone(parse_cell('⓪，03', 'value'))
        self.assertEqual(parse_cell('0', 'value'), {'value': 0.0})
        self.assertIsNone(parse_cell('1O.05', 'value'))
        self.assertEqual(parse_cell('A-B', 'datum'), {'label': 'A-B', 'members': ['A', 'B']})
        self.assertIsNone(parse_cell('A B', 'datum'))

    def test_conflicting_numeric_reads_do_not_produce_a_numeric_value(self):
        layout = {'rows': [[{'cellId': 'c0', 'role': 'type', 'symbol': {'types': ['CircularRunout']}},
                            {'cellId': 'c1', 'role': 'value', 'readings': [
                                {'fields': {'value': 0.05}}, {'fields': {'value': 0.5}}]}]]}
        candidate = fuse_frame(layout, 'circular runout')
        self.assertNotIn('value', candidate['normalizedValue'])
        self.assertNotIn('unit', candidate['normalizedValue'])
        self.assertIn('VALUE_READINGS_CONFLICT', candidate['issues'])

    def test_nested_ring_rejects_single_crossed_and_offset_controls(self):
        angles = np.linspace(0, 2 * np.pi, 33)
        circle = np.column_stack((np.cos(angles), np.sin(angles)))
        outer, inner = circle * .3 + .5, circle * .15 + .5
        library = load_symbols()
        def match(*paths):
            return match_symbol({'bounds': [0, 0, 1, 1],
                                 'sourceStrokeIds': [f'#{i}' for i in range(len(paths))],
                                 'paths': paths}, TYPE_CONTEXT, library)
        self.assertEqual(match(outer, inner)['symbolId'], 'GDT_CONCENTRIC_RINGS')
        self.assertEqual(match(outer)['symbolId'], 'GDT_CIRCULARITY')
        self.assertIsNone(match(outer, inner, [[.2, .2], [.8, .8]]))
        self.assertIsNone(match(outer, inner + [.06, 0]))

    def test_configured_nested_ring_limits_are_used_in_the_type_cell(self):
        library = load_symbols()
        symbol = next(row for row in library['symbols'] if row['symbolId'] == 'GDT_CONCENTRIC_RINGS')
        angles = np.linspace(0, 2 * np.pi, 33)
        ring = np.column_stack((np.cos(angles), np.sin(angles)))
        cell = {'bounds': [0, 0, 1, 1], 'sourceStrokeIds': ['#1', '#2'],
                'paths': [.5 + .3 * ring, .5 + .15 * ring + [.02, 0]]}
        self.assertEqual(match_symbol(cell, TYPE_CONTEXT, library)['symbolId'], symbol['symbolId'])
        symbol['recognitionParameters']['maxCenterOffsetRatio'] = .05
        self.assertIsNone(match_symbol(cell, TYPE_CONTEXT, library))

    def test_orientation_symbols_distinguish_frame_glyphs_from_cross_and_datum_letters(self):
        library = load_symbols()

        def match(*paths):
            return match_symbol({'bounds': [0, 0, 1, 1],
                                 'sourceStrokeIds': [f'#{i}' for i in range(len(paths))],
                                 'paths': paths}, TYPE_CONTEXT, library)

        bar = [[.15, .15], [.50, .15], [.85, .15]]
        self.assertEqual(match(bar, [[.50, .15], [.50, .85]])['symbolId'], 'GDT_PERPENDICULARITY')
        self.assertIsNone(match(bar, [[.15, .15], [.15, .85]]))
        self.assertIsNone(match([[.15, .5], [.85, .5]], [[.5, .15], [.5, .85]]))
        self.assertEqual(match([[.20, .15], [.50, .85]], [[.50, .15], [.80, .85]])['symbolId'], 'GDT_PARALLELISM')
        self.assertIsNone(match([[.20, .15], [.50, .85]], [[.51, .35], [.81, .95]]))
        self.assertEqual(match([[.30, .30], [.70, .30]], [[.15, .50], [.85, .50]],
                               [[.30, .70], [.70, .70]])['symbolId'], 'GDT_SYMMETRY')
        self.assertIsNone(match([[.15, .30], [.85, .30]], [[.15, .50], [.85, .50]],
                                [[.15, .70], [.85, .70]]))

    def test_unreadable_first_datum_does_not_renumber_second(self):
        layout = {'rows': [[{'cellId': 'c0', 'role': 'type'}, {'cellId': 'c1', 'role': 'value'},
                            {'cellId': 'c2', 'role': 'datum'}, {'cellId': 'c3', 'role': 'datum',
                             'readings': [{'fields': {'label': 'C'}}]}]]}
        self.assertEqual(fuse_frame(layout, '')['normalizedValue']['datumReferences'], [{'label': 'C', 'order': 2}])

    def test_runout_shaft_joining_scales_with_the_symbol_cell(self):
        arrow = [np.array([[.35, .15], [.475, .525], [.60, .875], [.45, .60]]),
                 np.array([[.60, .875], [.55, .575]])]
        library = load_symbols()
        for scale in (.11, .19, 1):
            with self.subTest(scale=scale):
                cell = {'bounds': [0, 0, scale, scale], 'sourceStrokeIds': ['#1', '#2'],
                        'paths': [path * scale for path in arrow]}
                self.assertEqual(match_symbol(cell, TYPE_CONTEXT, library)['symbolId'], 'GDT_CIRCULAR_RUNOUT')

    def test_closed_gdt_shapes_reject_rectangles_and_plain_rings(self):
        library = load_symbols()

        def match(*paths):
            return match_symbol({'bounds': [0, 0, 1, 1],
                                 'sourceStrokeIds': [f'#{i}' for i in range(len(paths))],
                                 'paths': paths}, TYPE_CONTEXT, library)

        self.assertEqual(match([[.2, .3], [.7, .3], [.8, .7], [.3, .7], [.2, .3]])['symbolId'], 'GDT_FLATNESS')
        self.assertIsNone(match([[.2, .3], [.8, .3], [.8, .7], [.2, .7], [.2, .3]]))
        angles = np.linspace(0, 2 * np.pi, 17)
        ring = np.column_stack((.26 * np.cos(angles), .20 * np.sin(angles))) + .5
        self.assertIsNone(match(ring))
        self.assertEqual(match(ring, [[.15, .50], [.85, .5]], [[.5, .20], [.5, .80]])['symbolId'], 'GDT_POSITION')
        self.assertIsNone(match(ring, [[.28, .23], [.73, .77]]))
        self.assertIsNone(match(ring, [[.15, .60], [.85, .60]], [[.5, .20], [.5, .80]]))
        self.assertEqual(match([[.15, .3], [.85, .3], [.75, .42], [.62, .50], [.50, .53],
                               [.38, .50], [.25, .42], [.15, .3]])['symbolId'], 'GDT_SURFACE_PROFILE')
        self.assertEqual(match([[.15, .35], [.25, .48], [.5, .55], [.75, .48], [.85, .35]])['symbolId'],
                         'GDT_LINE_PROFILE')
        self.assertIsNone(match([[.15, .3], [.85, .3], [.50, .53], [.15, .3]]))

    def test_roughness_check_rejects_a_symmetric_v_and_a_disconnected_crossbar(self):
        check = [('short', [(0, 0), (-3.5, -2.02)]), ('long', [(0, 0), (-7.5, 4.33)])]
        base = [('texture_check', ['short', 'long'])]
        self.assertEqual(surface_texture_geometry(check), base)
        self.assertEqual(surface_texture_geometry(check + [('bar', [(-3.5, -2.02), (-3.5, 2.02)])]),
                         base + [('texture_bar', ['short', 'long', 'bar'])])
        self.assertEqual(surface_texture_geometry(check + [('line', [(-4.5, -2), (-4.5, 2)])]), base)
        self.assertEqual(surface_texture_geometry([check[0], ('equal', [(0, 0), (-3.5, 2.02)])]), [])
        self.assertEqual(surface_texture_geometry([check[0], ('apart', [(0, .4), (-7.5, 4.73)])]), [])

    def test_datum_box_requires_a_contained_glyph_and_rejects_a_tolerance_frame(self):
        box = ('square', np.array([[0, 0], [5, 0], [5, 5], [0, 5], [0, 0]]))
        letter = ('letter', np.array([[1.4, 1.5], [2.4, 3.5], [3.4, 1.5]]))
        self.assertEqual(datum_box([box, letter])[0], 'square')
        self.assertIsNone(datum_box([box]))
        self.assertIsNone(datum_box([box, ('external', letter[1] + [6, 0])]))
        self.assertIsNone(datum_box([('frame', box[1] * [2, 1]), ('separator', np.array([[5, 0], [5, 5]])), letter]))


    def test_all_twenty_one_library_symbols_have_a_matching_glyph(self):
        from step_pmi_frame import VALUE_CONTEXT

        library = load_symbols()
        enabled = {row['symbolId']: row['geometry'] for row in library['symbols'] if row['enabled']}
        self.assertEqual(len(enabled), 21)

        angles = np.linspace(0, 2 * np.pi, 33)

        def ring(radius, center=(.5, .5)):
            return np.column_stack((np.cos(angles) * radius + center[0], np.sin(angles) * radius + center[1]))

        def cell(paths):
            return {'bounds': [0, 0, 1, 1], 'sourceStrokeIds': [f'#{index}' for index in range(len(paths))],
                    'paths': [np.asarray(path, dtype=float) for path in paths]}

        figures = [
            ('GDT_STRAIGHTNESS', TYPE_CONTEXT, [[(.15, .5), (.85, .5)]]),
            ('GDT_CIRCULARITY', TYPE_CONTEXT, [ring(.28)]),
            ('GDT_CYLINDRICITY', TYPE_CONTEXT, [ring(.22), [(.18, .28), (.82, .28)], [(.18, .72), (.82, .72)]]),
            ('GDT_LINE_PROFILE', TYPE_CONTEXT, [[(.15, .55), (.30, .485), (.50, .465), (.70, .485), (.85, .55)]]),
            ('GDT_SURFACE_PROFILE', TYPE_CONTEXT, [[(.15, .3), (.85, .3), (.75, .42), (.62, .50), (.50, .53),
                                                   (.38, .50), (.25, .42), (.15, .3)]]),
            ('GDT_FLATNESS', TYPE_CONTEXT, [[(.2, .3), (.7, .3), (.8, .7), (.3, .7), (.2, .3)]]),
            ('GDT_PARALLELISM', TYPE_CONTEXT, [[(.20, .15), (.50, .85)], [(.50, .15), (.80, .85)]]),
            ('GDT_PERPENDICULARITY', TYPE_CONTEXT, [[(.15, .15), (.50, .15), (.85, .15)], [(.50, .15), (.50, .85)]]),
            ('GDT_ANGULARITY', TYPE_CONTEXT, [[(.15, .25), (.55, .25)], [(.55, .25), (.85, .65)]]),
            ('GDT_POSITION', TYPE_CONTEXT, [ring(.26), [(.14, .5), (.86, .5)], [(.5, .14), (.5, .86)]]),
            ('GDT_CONCENTRIC_RINGS', TYPE_CONTEXT, [ring(.30), ring(.15)]),
            ('GDT_SYMMETRY', TYPE_CONTEXT, [[(.30, .30), (.70, .30)], [(.15, .50), (.85, .50)],
                                            [(.30, .70), (.70, .70)]]),
            ('GDT_CIRCULAR_RUNOUT', TYPE_CONTEXT, [[(.35, .15), (.475, .525), (.60, .875), (.45, .60)],
                                                   [(.60, .875), (.55, .575)]]),
            ('GDT_TOTAL_RUNOUT', TYPE_CONTEXT, [[(.38, .15), (.52, .85)], [(.52, .85), (.45, .68)],
                                                [(.52, .85), (.59, .68)], [(.68, .15), (.82, .85)],
                                                [(.82, .85), (.75, .68)], [(.82, .85), (.89, .68)]]),
            ('DIAMETER', VALUE_CONTEXT, [ring(.12, (.3, .5)), [(.23, .36), (.37, .64)]]),
            ('RADIUS', VALUE_CONTEXT, [[(.22, .15), (.22, .85)],
                                       [(.22, .85), (.40, .85), (.55, .80), (.58, .70), (.55, .62), (.30, .60)],
                                       [(.38, .50), (.66, .85)]]),
            ('MATERIAL_MODIFIER', VALUE_CONTEXT, [ring(.35), [(.40, .62), (.40, .38), (.50, .55), (.60, .38),
                                                              (.60, .62)]]),
        ]
        for symbol_id, context, paths in figures:
            with self.subTest(symbol=symbol_id):
                self.assertEqual(match_symbol(cell(paths), context, library)['symbolId'], symbol_id)

        roughness = [('short', np.array([(0, 0), (-3.5, -2.02)])), ('long', np.array([(0, 0), (-7.5, 4.33)])),
                     ('bar', np.array([(-3.5, -2.02), (-3.5, 2.02)])), ('circle', ring(1.2, (0, 0)))]
        texture = {glyph for glyph, _ in surface_texture_geometry(roughness)}
        self.assertEqual(texture, {'texture_check', 'texture_bar', 'texture_circle'})
        covered = {enabled[item[0]] for item in figures} | texture | {'datum_frame'}
        self.assertEqual(set(enabled.values()) - covered, set())


if __name__ == '__main__':
    unittest.main()
