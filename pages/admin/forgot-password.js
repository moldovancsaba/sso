// WHAT: The old admin-only password page leads to the normal one.
// WHY: Admins sign in with their normal account; this page changed a password in the retired
//      `users` collection, which no admin sign-in reads any more.
export async function getServerSideProps() {
  return { redirect: { destination: '/forgot-password', permanent: false } }
}

export default function AdminForgotPassword() {
  return null
}
