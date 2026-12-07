import './RoastersBusinesses.css';

import { farmer1 as vector1farmer } from '../media/publicImages'
import { publicImageProps } from '../media/publicImage'

import { brewLogo as roaster1, harmonyLogo as roaster2, fowerLogo as roaster3, thomsonsLogo as roaster4, blackPineLogo as roaster5 } from '../media/publicImages'
import { TextIconButton } from './Buttons';
import { useAuth } from '../contexts/AuthContext';

function Roasters() {
    const { currentUser } = useAuth();

    return (
        <div className="roastersb-container">
            
            <img {...publicImageProps(vector1farmer, '120px')} style={{width:120, height:120}} alt="" />
            <div className='roastersb-text'>
                <h2>We work with 30+ Roasters!</h2>
                <p>Some of the awesome businesses we work with</p>
            </div>
            <div className='roastersb-logos'>
                <a target='_blank' href='https://www.instagram.com/the_brew_project/?hl=es'><img {...publicImageProps(roaster1, '120px')} alt="" /></a>
                <a target='_blank' href='https://www.harmonycoffee.co.uk/'><img {...publicImageProps(roaster2, '120px')} alt="" /></a>
                <a target='_blank' href='https://www.fowercoffee.com/about'><img {...publicImageProps(roaster3, '120px')} alt="" /></a>
                <a target='_blank' href='https://www.thomsonscoffee.com/'><img {...publicImageProps(roaster4, '120px')} alt="" /></a>
                <a target='_blank' href='https://www.blackpine.coffee/'><img {...publicImageProps(roaster5, '120px')} alt="" /></a>
            </div>
            {currentUser ? (
                        // Usuario autenticado
                        <>
                            <TextIconButton text="Join the journey" color="#9ed1c4" route="/Portal" />
                        </>
                    ) : (
                        // Usuario no autenticado
                        <>
                            <TextIconButton text="Join the journey" color="#9ed1c4" route="/Signup" />
                        </>
                    )}
        </div>
    );
}

export default Roasters;
