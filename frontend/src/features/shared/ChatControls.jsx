import { ArrowDownOutlined, ArrowUpOutlined, StopOutlined } from '@ant-design/icons';
import { Button, Input } from 'antd';
import './chat-controls.css';

export function ChatInput({ sending, sendLabel, onStop, ...inputProps }) {
  const label = sending ? '停止生成' : sendLabel;
  return <div className="chat-entry">
    <Input.TextArea {...inputProps} variant="borderless" maxLength={4000}
      onPressEnter={event => {
        if (event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }} />
    <Button className="chat-entry-action" type={sending ? 'default' : 'primary'}
      htmlType={sending ? 'button' : 'submit'} shape="circle"
      icon={sending ? <StopOutlined /> : <ArrowUpOutlined />}
      aria-label={label} title={label} onClick={sending ? onStop : undefined}
      disabled={!sending && (inputProps.disabled || !inputProps.value.trim())} />
  </div>;
}

export function LatestReplyButton({ onClick }) {
  return <div className="chat-latest">
    <Button shape="circle" icon={<ArrowDownOutlined />} aria-label="回到最新回复"
      title="回到最新回复" onClick={onClick} />
  </div>;
}
