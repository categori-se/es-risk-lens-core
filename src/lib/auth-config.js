// Hosted identity is an optional, independently configured adapter.
export const cognitoAuthConfig=Object.freeze({region:"",userPoolId:"",clientId:"",hostedUiDomain:"",redirectUri:"http://127.0.0.1:4173/",logoutUri:"http://127.0.0.1:4173/",localRedirectUris:[],scopes:["openid","email","profile"]});
export function getCognitoAuthConfig(){return cognitoAuthConfig;}
