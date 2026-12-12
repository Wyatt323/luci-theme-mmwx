'use strict';
'require ui';
'require view';

return view.extend({
	render() {
		const form = document.getElementById('mmwx-login-form');
		const section = form.parentElement;
		const btn = section.querySelector('button[form="mmwx-login-form"]');
		ui.showModal('OpenWrt', Array.from(section.children), 'login');

		let submitting = false;
		form.addEventListener('submit', (ev) => {
			if (submitting) {
				ev.preventDefault();
				return;
			}

			submitting = true;
			btn.disabled = true;
			btn.textContent = _('Logging in…');
		});

		const { luci_username, luci_password } = form.elements;
		(luci_username.value ? luci_password : luci_username).focus();

		return '';
	},

	addFooter() {},

});
