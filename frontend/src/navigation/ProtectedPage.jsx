import { Result } from 'antd';
import { useOutletContext } from 'react-router-dom';
import { canAccess } from '../routes';

export default function ProtectedPage({ route, children }) {
  const { user } = useOutletContext();
  if (!canAccess(route, user)) {
    return (
      <div className="panel">
        <Result status="403" title="无权访问此页面" subTitle="当前账号没有接口返回的相应授权，请联系管理员或切换开发联调账号。" />
      </div>
    );
  }
  return children;
}
