const { authorizeAdminDepartment } = require('../src/middleware/auth');

function createResponse() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

describe('admin department authorization', () => {
  test('allows an admin only in the configured department', () => {
    const response = createResponse();
    const next = jest.fn();

    authorizeAdminDepartment('it')({
      user: { role: 'admin', adminDepartment: 'counselling' },
    }, response, next);

    expect(response.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  test('keeps unassigned legacy admins as the temporary transition bridge', () => {
    const response = createResponse();
    const next = jest.fn();

    authorizeAdminDepartment('it')({
      user: { role: 'admin', adminDepartment: null },
    }, response, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).not.toHaveBeenCalled();
  });
});
