import { Button, Form, Input, InputNumber, Select } from 'antd';

function fieldRules({ label, numericType, options, required }) {
  const requiredRule = required ? [{ required: true, message: `请填写${label}。`,
    ...(!options && !numericType && { whitespace: true }) }] : [];
  if (!numericType) return requiredRule;
  return [...requiredRule, {
    type: numericType,
    min: 0,
    transform: value => typeof value === 'string' && value.trim() ? Number(value) : value,
    message: `${label}须填写大于或等于 0 的${numericType === 'integer' ? '整数' : '数值'}。`,
  }];
}

export default function RecordForm({ definition, initialValues, onSave, busy, submit = '保存', className, children, id }) {
  return <Form id={id} layout="vertical" className={className} initialValues={initialValues} onFinish={onSave}>
    {definition.map(({ name, label, options, numericType, multiple, multiline, required = true, readOnly, placeholder, rows = 4, className: itemClassName }) => (
      <Form.Item key={Array.isArray(name) ? name.join('.') : name} name={name} label={label} className={itemClassName}
        rules={fieldRules({ label, numericType, options, required })}>
        {options ? <Select mode={multiple ? 'multiple' : undefined} disabled={readOnly} optionFilterProp="label"
          options={options.map(option => typeof option === 'string' ? { label: option, value: option } : option)} />
          : numericType ? <InputNumber readOnly={readOnly} placeholder={placeholder} style={{ width: '100%' }} />
            : multiline ? <Input.TextArea readOnly={readOnly} rows={rows} placeholder={placeholder} />
              : <Input readOnly={readOnly} placeholder={placeholder} />}
      </Form.Item>
    ))}
    {children}
    {submit && <Button type="primary" htmlType="submit" loading={busy}>{submit}</Button>}
  </Form>;
}

export const fieldDef = (label, name, props = {}) => ({ name, label, ...props });

