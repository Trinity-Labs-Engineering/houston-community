"""Curated, source-verified Guitarix recipes; all UI controls are normalized macros."""
from copy import deepcopy
from functools import lru_cache
import json
import math
from pathlib import Path

MODEL_PARAMETER_PREFIX = 'amp_model.'
MODEL_MODULES = ('JCM800Pre', 'poweramp', 'eqs', 'meridian', 'rectified', 'caliber')

@lru_cache(maxsize=1)
def catalog():
    return json.loads(Path(__file__).with_suffix('.json').read_text())

@lru_cache(maxsize=1)
def legacy_catalog():
    return json.loads(Path(__file__).with_name('amp_models_v1.json').read_text())

@lru_cache(maxsize=1)
def v2_catalog():
    return json.loads(Path(__file__).with_name('amp_models_v2.json').read_text())

@lru_cache(maxsize=1)
def v3_catalog():
    return json.loads(Path(__file__).with_name('amp_models_v3.json').read_text())

def model_for_id(model_id):
    return next((item for item in catalog()['models'] if item['id'] == model_id), None)

def _same_recipe(snapshot, model):
    # Display names can change without changing a saved preset's sound.
    return {key: value for key, value in snapshot.items() if key != 'name'} == {
        key: value for key, value in model.items() if key != 'name'
    }

def normalized_value(value, default):
    try:
        result = float(value)
    except (ValueError, TypeError):
        return default
    return max(0., min(1., result)) if math.isfinite(result) else default

def normalize_head(head, *, copy_recipe=True):
    # The recipe and controls are validated below and rebuilt from the catalog.
    # Keep unknown saved fields independent without copying the old recipe twice.
    result = deepcopy({key: value for key, value in head.items() if key not in ('recipe', 'controls')})
    model_id = str(result.get('modelId') or '')
    if not model_id:
        result.pop('modelId', None)
        result.pop('modelVersion', None)
        return result
    model = model_for_id(model_id)
    if model is None:
        raise ValueError(f'Unknown Guitarix amp model: {model_id}')
    raw = head.get('controls') if isinstance(head.get('controls'), dict) else {}
    version = result.get('modelVersion', catalog()['version'])
    snapshot = head.get('recipe')
    if version in (1, 2, 3) and version < catalog()['version']:
        previous_catalog = {1: legacy_catalog, 2: v2_catalog, 3: v3_catalog}[version]()
        previous = next((item for item in previous_catalog['models'] if item['id'] == model_id), None)
        if previous is None or (isinstance(snapshot, dict) and not _same_recipe(snapshot, previous)):
            raise ValueError(f'Guitarix amp recipe changed without a version migration: {model_id}')
        # Keep saved knob positions, but deliberately apply the new drive and
        # compensated output curves to existing presets too. Missing controls
        # use the new noon defaults. The v1
        # Presence/Shape removal still drops controls absent from this recipe.
        snapshot = None
    elif version != catalog()['version']:
        raise ValueError(f'Unsupported Guitarix amp recipe version: {version}')
    result['modelVersion'] = catalog()['version']
    if isinstance(snapshot, dict) and snapshot.get('id') == model_id and not _same_recipe(snapshot, model):
        raise ValueError(f'Guitarix amp recipe changed without a version migration: {model_id}')
    # DSP planning reads the validated catalog recipe. Editable and saved
    # heads own a copy so an edit cannot change another preset's sound.
    result['recipe'] = deepcopy(model) if copy_recipe else model
    result['controls'] = {c['id']: normalized_value(raw.get(c['id'], c['default']), c['default']) for c in model['controls']}
    # Compatibility only. Runtime selectors are resolved by ID against the live
    # Guitarix inventory; these values never select a curated circuit.
    result['tubeIndex'] = 18 if model['tube'] == 'noamp' else (14 if model['recipeId'] == 'princeton' else 0)
    return result

def parameter_name(model_id, control_id):
    return f'{MODEL_PARAMETER_PREFIX}{model_id}.{control_id}'

def parameter_key(model_id, control_id):
    return f'amp_model_{model_id}_{control_id}'.replace('-', '_')

def definitions(model):
    return [{'key': parameter_key(model['id'], c['id']), 'gtx_name': parameter_name(model['id'], c['id']),
             'display_name': c['label'], 'label': c['label'], 'pot_type': 'Fader' if c['id'] == 'level' else 'Pot',
             'min': 0., 'max': 1., 'step': .001, 'default': c['default']} for c in model['controls']]

def control_for_parameter(model, name):
    return next((c for c in model['controls'] if name in (parameter_name(model['id'], c['id']), parameter_key(model['id'], c['id']))), None)

def mapped_values(control, value):
    value = normalized_value(value, control['default'])
    result = {}
    for target in control['targets']:
        points = target['points']
        for (x0, y0), (x1, y1) in zip(points, points[1:]):
            if value <= x1:
                result[target['parameter']] = y0 + (y1-y0)*(value-x0)/(x1-x0)
                break
    return result

def output_compensation_db(model, values):
    """Interpolate measured post-amp trim, including Gain/Master interaction.

    Rows follow the first control, columns the optional second control. These
    are static control curves, not an audio-level detector or compressor.
    """
    compensation = model.get('outputCompensation')
    if not compensation:
        return 0.0
    positions = compensation['positions']
    axes = []
    for control_id in compensation['controls']:
        control = next(c for c in model['controls'] if c['id'] == control_id)
        value = normalized_value(values.get(control_id, control['default']), control['default'])
        index = next(i for i in range(len(positions) - 1) if value <= positions[i + 1])
        weight = (value - positions[index]) / (positions[index + 1] - positions[index])
        axes.append((index, weight))
    trims = compensation['trimDb']
    row, row_weight = axes[0]
    if len(axes) == 1:
        low, high = trims[row], trims[row + 1]
    else:
        column, weight = axes[1]
        low = trims[row][column] * (1 - weight) + trims[row][column + 1] * weight
        high = trims[row + 1][column] * (1 - weight) + trims[row + 1][column + 1] * weight
    return low * (1 - row_weight) + high * row_weight

def shared_output_level_db(model, values):
    """Contribution to the existing clean gain stage before NAM/IR."""
    result = output_compensation_db(model, values)
    level = next(c for c in model['controls'] if c['id'] == 'level')
    result += mapped_values(level, values.get('level', level['default'])).get('houston.amp_level', 0.0)
    return result

def selector_index(sock, parameter, selector_id):
    enums = getattr(sock, 'parameter_enums', None)
    if not isinstance(enums, dict) or parameter not in enums:
        raise ValueError(f'Guitarix does not expose the required selector {parameter}')
    values = enums[parameter]
    for index, pair in enumerate(values):
        if pair[0] == selector_id:
            return index
    raise ValueError(f'Guitarix {parameter} has no mode {selector_id}')
