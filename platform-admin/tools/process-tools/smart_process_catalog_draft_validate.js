function main(params) {
  const { area, schemaVersion, template, values } = params || {};
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const key = value => typeof value === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(value);
  const own = (source, name) => Object.prototype.hasOwnProperty.call(source, name);
  const types = ['text', 'number', 'range', 'enum', 'date', 'codes', 'object'];
  if (!['knowledge', 'rules', 'resources'].includes(area) || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1
    || !Array.isArray(template) || !template.length || template.length > 60
    || !object(values) || Object.keys(values).length > 60) return { success: false, error: 'INVALID_INPUT' };
  if (!template.every(field => object(field) && key(field.key) && types.includes(field.type)
    && (field.min === undefined || Number.isFinite(field.min)) && (field.max === undefined || Number.isFinite(field.max))
    && !(field.min > field.max)
    && (field.type !== 'enum' || (Array.isArray(field.options) && field.options.length > 0
      && field.options.length <= 60 && field.options.every(option => typeof option === 'string'))))
    || new Set(template.map(field => field.key)).size !== template.length) {
    return { success: false, error: 'INVALID_TEMPLATE' };
  }
  const fields = new Set(template.map(field => field.key));
  if (template.some(field => field.requiredWhen !== undefined && (!object(field.requiredWhen)
    || !fields.has(field.requiredWhen.key) || field.requiredWhen.key === field.key || !own(field.requiredWhen, 'equals')))) {
    return { success: false, error: 'INVALID_TEMPLATE' };
  }
  const issues = Object.keys(values).filter(name => !fields.has(name)).map(key => ({ key, code: 'UNKNOWN_FIELD' }));
  for (const field of template) {
    const value = own(values, field.key) ? values[field.key] : undefined;
    const condition = field.requiredWhen;
    const required = field.required === true || Boolean(condition && own(values, condition.key)
      && values[condition.key] === condition.equals);
    if (value == null || (typeof value === 'string' && !value.trim())) {
      if (required) issues.push({ key: field.key, code: 'REQUIRED' });
      continue;
    }
    const numeric = number => Number.isFinite(number) && (!field.integer || Number.isInteger(number))
      && (field.min === undefined || number >= field.min) && (field.max === undefined || number <= field.max);
    const valid = {
      text: () => typeof value === 'string' && value.length <= 5000,
      number: () => numeric(value),
      range: () => object(value) && Object.keys(value).every(name => ['min', 'max'].includes(name))
        && (value.min == null ? !required : numeric(value.min)) && (value.max == null ? !required : numeric(value.max))
        && (value.min == null || value.max == null || value.min <= value.max),
      enum: () => field.options.includes(value),
      date: () => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value,
      codes: () => Array.isArray(value) && value.length <= 100 && (!required || value.length > 0)
        && value.every(code => typeof code === 'string' && /^[a-z0-9][a-z0-9_.:-]{0,99}$/i.test(code)),
      object: () => object(value),
    };
    if (!valid[field.type]()) issues.push({ key: field.key, code: 'INVALID_VALUE' });
  }
  return { success: true, scope: 'provided_template', area, schemaVersion, valid: issues.length === 0, issues };
}
