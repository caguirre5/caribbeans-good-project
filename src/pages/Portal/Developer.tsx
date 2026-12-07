import Loader from '../../components/Loader';
import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import PortalRoleManager from './AdminSection/PortalRoleManager';
import type { ManagedPortalRole } from '../../utils/portalRoles';

const Developer: React.FC = () => {
  const { userRoles, rolesLoading } = useAuth();
  const [role, setRole] = useState<ManagedPortalRole>('owner');
  if (rolesLoading) return <Loader label="Checking permissions..." />;
  if (!userRoles.includes('developer')) return null;
  return (
    <div className='min-w-0 max-w-full px-4 py-5 lg:pr-10'>
      <h1 className='text-2xl font-bold text-[#044421]'>Developer</h1>
      <div role='group' aria-label='Managed role' className='mb-4 mt-3 flex gap-2 border-b border-gray-200'>
        {(['owner', 'admin'] as const).map((value) => (
          <button key={value} type='button' aria-pressed={role === value} onClick={() => setRole(value)} className={'border-b-2 px-3 py-2 text-sm font-semibold ' + (role === value ? 'border-[#174B3D] text-[#174B3D]' : 'border-transparent text-gray-500')}>
            {value === 'owner' ? 'Owners' : 'Administrators'}
          </button>
        ))}
      </div>
      <PortalRoleManager key={role} role={role} />
    </div>
  );
};

export default Developer;
