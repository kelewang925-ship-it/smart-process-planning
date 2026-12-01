import { Button, Form, Input, Select } from 'antd';

export default function RecordForm({ definition, initialValues, onSave, busy, submit = '保存', className, children, id }) {
  return <Form id={id} layout="vertical" className={className} initialValues={initialValues} onFinish={onSave}>
    {definition.map(({ name, label, options, multiple, multiline, required = true, readOnly, placeholder, rows = 4, className: itemClassName }) => (
      <Form.Item key={Array.isArray(name) ? name.join('.') : name} name={name} label={label} className={itemClassName}
        rules={required ? [{ required: true, ...(!options ? { whitespace: true } : {}) }] : []}>
        {options ? <Select mode={multiple ? 'multiple' : undefined} disabled={readOnly} optionFilterProp="label"
          options={options.map(option => typeof option === 'string' ? { label: option, value: option } : option)} />
          : multiline ? <Input.TextArea readOnly={readOnly} rows={rows} placeholder={placeholder} />
            : <Input readOnly={readOnly} placeholder={placeholder} />}
      </Form.Item>
    ))}
    {children}
    {submit && <Button type="primary" htmlType="submit" loading={busy}>{submit}</Button>}
  </Form>;
}

export const fieldDef = (label, name, props = {}) => ({ name, label, ...props });

