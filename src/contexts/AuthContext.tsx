import React, {createContext, useContext, useEffect, useState} from "react";
import {User, onAuthStateChanged} from 'firebase/auth'
import {auth} from '../firebase/firebase'
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { portalRolesOf } from '../utils/portalRoles';

interface AuthContextType {
    currentUser: User | null;
    loading:boolean;
    userRoles: string[];
    rolesLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
}

export const AuthProvider: React.FC<{ children: React.ReactNode}> = ({children}) => {
    const [currentUser, setCurrentUser] = useState<User|null>(null);
    const [loading, setLoading] = useState(true);
    const [userRoles, setUserRoles] = useState<string[]>([]);
    const [rolesLoading, setRolesLoading] = useState(true);

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, (user) => {
            setUserRoles([]);
            setRolesLoading(Boolean(user));
            setCurrentUser(user);
            setLoading(false);
        });

        return () => unsubscribe();
    }, []);

    useEffect(() => {
        if (!currentUser) {
            setUserRoles([]);
            setRolesLoading(false);
            return;
        }
        setRolesLoading(true);
        return onSnapshot(doc(db, 'users', currentUser.uid), (snapshot) => {
            setUserRoles(portalRolesOf(snapshot.data()?.roles));
            setRolesLoading(false);
        }, (error) => {
            console.error('Error loading portal roles:', error);
            setUserRoles([]);
            setRolesLoading(false);
        });
    }, [currentUser?.uid]);

    const value = {
        currentUser,
        loading,
        userRoles,
        rolesLoading,
    }

    return <AuthContext.Provider value={value}>{!loading && children}</AuthContext.Provider>
}
