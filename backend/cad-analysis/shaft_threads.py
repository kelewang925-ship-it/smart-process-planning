"""Classify explicitly designated threads on exactly mapped STEP PMI faces."""

from collections import defaultdict
from fractions import Fraction
import math
import re

from OCP.BRepAdaptor import BRepAdaptor_Surface

from shaft_turning import TOLERANCE, face_index, manufacture


DECIMAL = r"[0-9]+(?:\.[0-9]+)?"
INCH_SIZE = rf"(?:[0-9]+[- ]+)?[0-9]+/[1-9][0-9]*|{DECIMAL}"
METRIC = re.compile(rf"(M|Tr)\s*({DECIMAL})(?:\s*x\s*({DECIMAL})(?:\s*\(\s*P\s*({DECIMAL})\s*\))?)?"
                    r"(?:\s*-\s*((?:[0-9]+[A-Za-z]){1,2}))?", re.IGNORECASE)
UNIFIED = re.compile(rf"(#[0-9]+|{INCH_SIZE})\s*-\s*([1-9][0-9]*)\s*(UNEF|UNF|UNC)"
                     r"(?:\s*-\s*([123][AB]))?", re.IGNORECASE)
ISO_PIPE = re.compile(rf"(Rc|Rp|R|G)\s*({INCH_SIZE})(?:\s*-?\s*([AB]))?", re.IGNORECASE)
AMERICAN_PIPE = re.compile(rf"({INCH_SIZE})(?:\s*-\s*([1-9][0-9]*))?\s*(NPTF|NPT)", re.IGNORECASE)
AMERICAN_PIPE_PREFIX = re.compile(rf"(NPTF|NPT)\s*({INCH_SIZE})(?:\s*-\s*([1-9][0-9]*))?", re.IGNORECASE)
THREAD_PREFIX = re.compile(r"^(内螺纹(?:孔)?|外螺纹|螺纹|internal thread|external thread|thread)"
                           r"\s*[:：]?\s*", re.IGNORECASE)


def _number(text):
    """Convert a positive numeric token without assigning a default specification."""
    if not text or len(text) > 12:
        return None
    value = float(text)
    return value if math.isfinite(value) and value > 0 else None


def _inch_size(text):
    if len(text) > 20:
        return None
    terms = re.split(r"[- ]+", text)
    value = sum(Fraction(term) for term in terms)
    return float(value) if value > 0 else None


def parse_thread_label(label, *, typed=False):
    if not isinstance(label, str) or not label.strip() or len(label) > 160:
        return None
    designation = label.strip()
    value = designation.translate(str.maketrans({"×": "x", "–": "-", "−": "-", "／": "/"}))
    prefix = THREAD_PREFIX.match(value)
    side = None
    if prefix:
        name = prefix[1].lower()
        side = "internal" if name.startswith(("内", "internal")) else "external" if name.startswith(("外", "external")) else None
        value = value[prefix.end():]
    parameters = {"designation": designation}
    length = re.search(rf"\s+(?:有效长度|thread length)\s*[:=：]?\s*({DECIMAL})\s*mm$", value, re.IGNORECASE)
    if length:
        parameters["lengthMm"] = _number(length[1])
        if parameters["lengthMm"] is None:
            return None
        value = value[:length.start()]
    hand = re.search(r"(?:\s*-\s*|\s+)(LH|RH|左旋|右旋)$", value, re.IGNORECASE)
    if hand:
        parameters["handedness"] = "left" if hand[1].upper() in {"LH", "左旋"} else "right"
        value = value[:hand.start()]

    if match := METRIC.fullmatch(value):
        series, diameter, pitch_or_lead, explicit_pitch, grade = match.groups()
        series = series.upper()
        diameter_mm = _number(diameter)
        pitch = _number(explicit_pitch or pitch_or_lead)
        if diameter_mm is None or ((pitch_or_lead or explicit_pitch) and pitch is None):
            return None
        parameters.update(series="M" if series == "M" else "Tr", nominalDiameterMm=diameter_mm)
        if pitch is not None:
            parameters["pitchMm"] = pitch
        if explicit_pitch:
            if series != "TR" or (lead := _number(pitch_or_lead)) is None:
                return None
            starts = round(lead / pitch)
            if starts < 1 or abs(lead - starts * pitch) > TOLERANCE:
                return None
            parameters.update(leadMm=lead, starts=starts)
        return ("metric" if series == "M" else "trapezoidal", side, grade, parameters)
    if match := UNIFIED.fullmatch(value):
        size, tpi, series, grade = match.groups()
        series = series.upper()
        if (count := _number(tpi)) is None:
            return None
        if size.startswith("#"):
            if len(size) > 4:
                return None
            parameters["nominalSize"] = size
        else:
            if (diameter := _inch_size(size)) is None:
                return None
            parameters.update(nominalSize=size, nominalDiameterMm=diameter * 25.4)
        parameters.update(series=series, pitchMm=25.4 / count, threadsPerInch=count)
        return (series.lower(), side, grade.upper() if grade else None, parameters)
    if match := ISO_PIPE.fullmatch(value):
        series, size, grade = match.groups()
        series = series.upper()
        if _inch_size(size) is None or (series == "R" and not (typed or prefix)) or (grade and series != "G"):
            return None
        parameters.update(series={"RC": "Rc", "RP": "Rp"}.get(series, series), nominalSize=size)
        return (series.lower(), side, grade.upper() if grade else None, parameters)
    if match := AMERICAN_PIPE.fullmatch(value):
        size, tpi, series = match.groups()
    elif match := AMERICAN_PIPE_PREFIX.fullmatch(value):
        series, size, tpi = match.groups()
    else:
        return None
    if _inch_size(size) is None:
        return None
    series = series.upper()
    parameters.update(series=series, nominalSize=size)
    if tpi:
        if (count := _number(tpi)) is None:
            return None
        parameters.update(pitchMm=25.4 / count, threadsPerInch=count)
    return (series.lower(), side, None, parameters)


def _thread_surface(face):
    from cadquery import Vector

    kind = face.geomType()
    if kind not in {"CYLINDER", "CONE"}:
        return None
    adaptor = BRepAdaptor_Surface(face.wrapped)
    surface = adaptor.Cylinder() if kind == "CYLINDER" else adaptor.Cone()
    axis = Vector(*surface.Axis().Direction().Coord())
    origin = Vector(*surface.Location().Coord())
    u = (adaptor.FirstUParameter() + adaptor.LastUParameter()) / 2
    v = (adaptor.FirstVParameter() + adaptor.LastVParameter()) / 2
    point = Vector(*adaptor.Value(u, v).Coord())
    offset = point - origin
    radial = offset - axis * offset.dot(axis)
    if radial.Length <= TOLERANCE:
        return None
    alignment = face.normalAt(point).dot(radial.normalized())
    if abs(alignment) <= TOLERANCE:
        return None
    if kind == "CONE":
        origin = Vector(*surface.Apex().Coord())
        if (point - origin).dot(axis) < 0:
            axis = -axis
    size = surface.Radius() if kind == "CYLINDER" else abs(surface.SemiAngle())
    return ("external" if alignment > 0 else "internal", kind, origin, axis, size)


def _thread_faces(geometry, annotation):
    if annotation.get("mappingStatus") != "exact":
        return []
    references = annotation.get("references", [])
    if any(ref.get("mappingStatus") != "exact" or ref.get("geometryType") not in (None, "face")
           for ref in references):
        return []
    face_ids = {face_id for ref in references for face_id in ref.get("faceIds", [])}
    return sorted(face_ids) if face_ids <= geometry.keys() else []


def _annotation_spec(annotation):
    labels = (annotation.get("semanticName"), (annotation.get("presentation") or {}).get("name"))
    typed = annotation["annotationType"] == "thread" or any(
        isinstance(label, str) and THREAD_PREFIX.fullmatch(label.strip()) for label in labels)
    specs = [spec for label in labels if (spec := parse_thread_label(label, typed=typed))]
    if not specs:
        return None
    specs.sort(key=lambda spec: len(spec[3]) + bool(spec[2]), reverse=True)
    series, side, grade, parameters = specs[0]
    for other_series, other_side, other_grade, other_parameters in specs[1:]:
        if (other_series != series or (side and other_side and other_side != side)
                or (grade and other_grade and other_grade != grade)
                or any(parameters[key] != value for key, value in other_parameters.items()
                       if key in parameters and key != "designation")):
            return None
        for key, value in other_parameters.items():
            parameters.setdefault(key, value)
        side = side or other_side
        grade = grade or other_grade
    return series, side, grade, parameters


def thread_candidates(faces, annotations):
    _, geometry = face_index(faces)
    candidates = {}
    by_face = defaultdict(set)
    surfaces = {}
    for annotation in annotations:
        if annotation.get("annotationType") not in {"graphic", "dimension", "thread"}:
            continue
        spec = _annotation_spec(annotation)
        if not spec:
            continue
        series, side_hint, grade, parameters = spec
        face_ids = _thread_faces(geometry, annotation)
        if not face_ids:
            continue
        for face_id in face_ids:
            if face_id not in surfaces:
                surfaces[face_id] = _thread_surface(geometry[face_id])
        if any(surfaces[face_id] is None for face_id in face_ids):
            continue
        side, kind, origin, axis, size = surfaces[face_ids[0]]
        if any(other_side != side or other_kind != kind or abs(other_size - size) > TOLERANCE
               or (abs(other_axis.dot(axis)) if kind == "CYLINDER" else other_axis.dot(axis)) < 1 - 1e-8
               or ((other_origin - origin).cross(axis) if kind == "CYLINDER" else other_origin - origin).Length > TOLERANCE
               for other_side, other_kind, other_origin, other_axis, other_size in
               (surfaces[face_id] for face_id in face_ids)):
            continue
        required_side = {"r": "external", "rc": "internal", "rp": "internal"}.get(series)
        if (side_hint and side_hint != side) or (required_side and required_side != side):
            continue
        tapered = series in {"r", "rc", "npt", "nptf"}
        if kind == "CONE" and not tapered:
            continue
        nominal = parameters.get("nominalDiameterMm")
        pitch = parameters.get("pitchMm")
        # A cosmetic thread can retain major or minor diameter. Pipe size is a separate designation.
        if kind == "CYLINDER" and nominal and pitch and abs(2 * size - nominal) > 2 * pitch + TOLERANCE:
            continue
        if grade:
            if series in {"unc", "unf", "unef"} and grade[-1] != ("B" if side == "internal" else "A"):
                continue
            if series == "g" and side != "external":
                continue
            if series in {"metric", "trapezoidal"} and any(
                    letter.isupper() != (side == "internal") for letter in grade if letter.isalpha()):
                continue
            parameters["grade"] = grade
        parameters.update(form="tapered" if tapered else "parallel", evidence="STEP_PMI")
        feature_type = f"{series}_{side}_thread"
        signature = (feature_type, tuple(sorted((key, value) for key, value in parameters.items() if key != "designation")))
        groups = candidates.setdefault(signature, [])
        covered = set(face_ids)
        annotation_ids = {annotation["annotationId"]}
        for group in groups[:]:
            if covered.intersection(group[0]):
                covered.update(group[0])
                annotation_ids.update(group[2])
                groups.remove(group)
        groups.append((covered, parameters, annotation_ids))
        for face_id in face_ids:
            by_face[face_id].add(signature)
    return [(feature_type, sorted(face_ids), {**parameters, "pmiAnnotationIds": sorted(annotation_ids)})
            for (feature_type, _), groups in candidates.items()
            for face_ids, parameters, annotation_ids in groups
            if all(len(by_face[face_id]) == 1 for face_id in face_ids)]


def threads(candidates, kind, definition, *, skipped):
    rows = [manufacture(kind, definition, {"thread": face_ids}, parameters,
                        "螺纹系列取自明确标注，加工面沿 STEP PMI 精确引用绑定。", skipped)
            for candidate, face_ids, parameters in candidates if candidate == kind]
    for row in rows:
        row["source"] = "pmi"
    return rows
