// store/user/actions.js
import { UserService } from '@/services/user.service'

export default {
  updateUserLocation({ commit }, location) {
    commit('setUserLocation', location)
  },
  async updateUserLanguage({ commit, rootGetters }, language) {
    commit('setUserLanguage', language)

    // Persist the recipient locale so background notifications and email can be
    // rendered in the user's language. Anonymous language switching stays local.
    if (rootGetters['auth/isUserAuthenticated']) {
      try {
        await UserService.updateCurrentUser({ preferredLocale: language })
      } catch (error) {
        console.error('Failed to persist notification language preference:', error)
      }
    }
  },
  async retrieveUserInformation({ commit }) {
    try {
      const response = await UserService.getCurrentUser()
      if (response.data) {
        commit('setUserInformation', response.data)
      }
    } catch (error) {
      console.error('Failed to retrieve user information!', error)
    }
  }
}
