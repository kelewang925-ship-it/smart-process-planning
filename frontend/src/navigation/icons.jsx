import {
  UnorderedListOutlined, ApartmentOutlined, BookOutlined, AuditOutlined,
  SafetyCertificateOutlined, DatabaseOutlined, ToolOutlined, BulbOutlined,
  AppstoreOutlined, SettingOutlined, LayoutOutlined,
} from '@ant-design/icons';

const icons = {
  UnorderedListOutlined, ApartmentOutlined, BookOutlined, AuditOutlined,
  SafetyCertificateOutlined, DatabaseOutlined, ToolOutlined, BulbOutlined,
  AppstoreOutlined, SettingOutlined, LayoutOutlined,
};

export function navIcon(name) {
  const Icon = icons[name];
  return Icon ? <Icon /> : null;
}
