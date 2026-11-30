import {
  UnorderedListOutlined, ApartmentOutlined, BookOutlined, AuditOutlined,
  SafetyCertificateOutlined, DatabaseOutlined, ToolOutlined, BulbOutlined,
  AppstoreOutlined, SettingOutlined,
} from '@ant-design/icons';

const icons = {
  UnorderedListOutlined, ApartmentOutlined, BookOutlined, AuditOutlined,
  SafetyCertificateOutlined, DatabaseOutlined, ToolOutlined, BulbOutlined,
  AppstoreOutlined, SettingOutlined,
};

export function navIcon(name) {
  const Icon = icons[name];
  return Icon ? <Icon /> : null;
}
